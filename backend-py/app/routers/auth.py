from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Request
from pydantic import StringConstraints, model_validator

from ..auth import authenticate, ctx
from ..config import env
from ..errors import AppError, unauthorized
from ..http import ApiJSONResponse, ok, respond
from ..middleware import auth_limiter, email_taken_limiter, limit, reset_email_limiter, signup_email_limiter
from ..services import auth_service as auth
from ..uploads import PHOTO, receive
from ..validation import Email, Phone, Schema, Trimmed, validate

router = APIRouter(prefix="/auth")
COOKIE = "dp_rt"
Password = Annotated[str, StringConstraints(min_length=6, max_length=128)]
SixDigitCode = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9]{6}$")]


class RegisterBody(Schema):
    # Phone and currency are no longer collected at sign-up; a client that still sends them is ignored (unknown fields
    # are dropped). New riders get the platform's default currency.
    fullName: Trimmed(2, 120)
    email: Email
    password: Password
    confirmPassword: str
    # The emailed code from /register/start. Required while sign-up needs email verification, ignored otherwise.
    code: SixDigitCode | None = None

    @model_validator(mode="after")
    def passwords_match(self):
        if self.password != self.confirmPassword:
            raise ValueError("Passwords do not match")
        return self


class SignupStartBody(Schema):
    fullName: Trimmed(2, 120)
    email: Email


class SignupVerifyBody(Schema):
    email: Email
    code: SixDigitCode


class LoginBody(Schema):
    email: Email
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    client: Literal["mobile", "web"] = "mobile"


class GoogleBody(Schema):
    idToken: Annotated[str, StringConstraints(strip_whitespace=True, min_length=20, max_length=4096)]


class RefreshBody(Schema):
    refreshToken: Annotated[str, StringConstraints(min_length=20, max_length=200)] | None = None
    client: Literal["mobile", "web"] = "mobile"


class ProfileBody(Schema):
    nullable_fields = frozenset({"city", "phone"})
    fullName: Trimmed(2, 120) | None = None
    phone: Phone | None = None  # optional; null removes it
    routePreference: Literal["smart", "nearest_first", "shortest"] | None = None
    notificationsEnabled: bool | None = None
    # A city name sets the rider's service area by hand; null clears it so GPS detection takes over.
    city: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None

    @model_validator(mode="after")
    def not_empty(self):
        if not self.model_fields_set:
            raise ValueError("Nothing to update")
        return self


class PasswordBody(Schema):
    currentPassword: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    newPassword: Password
    client: Literal["mobile", "web"] = "mobile"


ResetCode = SixDigitCode


class ForgotBody(Schema):
    email: Email


class ResetCodeBody(Schema):
    email: Email
    code: ResetCode


class ResetBody(ResetCodeBody):
    newPassword: Password
    confirmPassword: str

    @model_validator(mode="after")
    def passwords_match(self):
        if self.newPassword != self.confirmPassword:
            raise ValueError("Passwords do not match")
        return self


def _cookie_kwargs() -> dict:
    return {"httponly": True, "secure": env.cookie_secure, "samesite": env.COOKIE_SAMESITE, "path": "/api/v1/auth"}


def _respond(result: dict, client: str, status: int = 200) -> ApiJSONResponse:
    """Web clients get the refresh token as an httpOnly cookie; mobile clients receive it in the JSON body."""
    refresh_token = result.pop("refreshToken")
    if client == "web":
        response = ApiJSONResponse(ok(result), status_code=status)
        max_age = env.REFRESH_TOKEN_TTL_DAYS * 86_400
        response.set_cookie(COOKIE, refresh_token, max_age=max_age, expires=max_age, **_cookie_kwargs())
        return response
    return ApiJSONResponse(ok({**result, "refreshToken": refresh_token}), status_code=status)


def _require_csrf_header(request: Request) -> None:
    if request.cookies.get(COOKIE) and request.headers.get("x-requested-with") != "XMLHttpRequest":
        raise unauthorized("Missing X-Requested-With header", "CSRF_BLOCKED")


@router.post("/register")
async def register(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=RegisterBody))["body"]
    # An IP that keeps hitting taken emails is probing for accounts: once over the cap it is refused whether or not
    # the next email is free, so the 429 itself tells it nothing.
    if await email_taken_limiter.exceeded(request.state.ip):
        raise AppError(429, "RATE_LIMITED", email_taken_limiter.message)
    data = body.model_dump(exclude={"confirmPassword"})
    try:
        return _respond(await auth.register(data, ctx(request)), "mobile", 201)
    except AppError as error:
        if error.code == "EMAIL_TAKEN":
            await email_taken_limiter.check(request.state.ip)
        raise


# Sign-up in three steps: name + email → emailed 6-digit code → password (the code is sent again with it).
@router.post("/register/start")
async def register_start(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=SignupStartBody))["body"]
    if await email_taken_limiter.exceeded(request.state.ip):
        raise AppError(429, "RATE_LIMITED", email_taken_limiter.message)
    if env.signup_needs_code:
        # Per address as well as per IP, so nobody can flood one inbox with codes from many IPs.
        await signup_email_limiter.check(body.email.lower())
    try:
        return respond(await auth.start_signup(full_name=body.fullName, email=body.email, ctx=ctx(request)))
    except AppError as error:
        if error.code == "EMAIL_TAKEN":
            await email_taken_limiter.check(request.state.ip)
        raise


@router.post("/register/verify")
async def register_verify(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=SignupVerifyBody))["body"]
    return respond(await auth.verify_signup_code(body.email, body.code))


@router.post("/login")
async def login(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=LoginBody))["body"]
    return _respond(await auth.login(email=body.email, password=body.password, client=body.client, ctx=ctx(request)), body.client)


@router.post("/google")
async def google_sign_in(request: Request):
    """"Continue with Google" from the mobile app: verifies Google's ID token and returns the same session /auth/login does."""
    await limit(request, auth_limiter)
    body = (await validate(request, body=GoogleBody))["body"]
    result, created = await auth.google_sign_in(token=body.idToken, ctx=ctx(request))
    return _respond(result, "mobile", 201 if created else 200)


@router.post("/refresh")
async def refresh(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=RefreshBody))["body"]
    presented = body.refreshToken
    if body.client == "web":
        _require_csrf_header(request)
        presented = request.cookies.get(COOKIE)
    return _respond(await auth.refresh(presented, ctx(request)), body.client)


@router.post("/logout")
async def logout(request: Request):
    body = (await validate(request, body=RefreshBody))["body"]
    if body.client == "web":
        _require_csrf_header(request)
    await auth.logout(request.cookies.get(COOKIE) if body.client == "web" else body.refreshToken)
    response = respond({"loggedOut": True})
    if body.client == "web":
        response.delete_cookie(COOKIE, **_cookie_kwargs())
    return response


@router.get("/me")
async def me(request: Request):
    actor = await authenticate(request)
    return respond(await auth.get_profile(actor["id"]))


@router.patch("/me")
async def update_me(request: Request):
    actor = await authenticate(request)
    body = (await validate(request, body=ProfileBody))["body"]
    return respond(await auth.update_profile(actor["id"], body.provided()))


@router.post("/me/avatar")
async def set_avatar(request: Request):
    actor = await authenticate(request)
    file = await receive(request, PHOTO)
    if file is None:
        raise AppError(400, "UPLOAD_ERROR", "Choose a photo")
    return respond(await auth.set_avatar(actor["id"], file))


@router.delete("/me/avatar")
async def remove_avatar(request: Request):
    actor = await authenticate(request)
    return respond(await auth.set_avatar(actor["id"], None))


@router.post("/change-password")
async def change_password(request: Request):
    await limit(request, auth_limiter)
    actor = await authenticate(request)
    body = (await validate(request, body=PasswordBody))["body"]
    # Every older session (and access token) is now dead; this one continues with the fresh tokens returned here.
    return _respond(await auth.change_password(actor["id"], body.currentPassword, body.newPassword, ctx(request)), body.client)


# Forgot password: request a code by email → (optionally) check it → set the new password, then sign in as usual.
@router.post("/forgot-password")
async def forgot_password(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=ForgotBody))["body"]
    # Per address as well as per IP, so nobody can flood one inbox with codes from many IPs.
    await reset_email_limiter.check(body.email.lower())
    # The rider is told when the email has no account, so they sign up instead of waiting for a code. That answer can be
    # used to probe for accounts, so it shares sign-up's cap on unknown/taken emails per IP.
    if await email_taken_limiter.exceeded(request.state.ip):
        raise AppError(429, "RATE_LIMITED", email_taken_limiter.message)
    if not await auth.is_registered(body.email):
        await email_taken_limiter.check(request.state.ip)
        raise AppError(404, "EMAIL_NOT_REGISTERED", "This email is not registered. Please sign up first.")
    auth.request_password_reset(body.email, ctx(request))
    return respond({"sent": True, "message": "A reset code is on its way."})


@router.post("/reset-password/verify")
async def verify_reset_code(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=ResetCodeBody))["body"]
    return respond(await auth.verify_reset_code(body.email, body.code))


@router.post("/reset-password")
async def reset_password(request: Request):
    await limit(request, auth_limiter)
    body = (await validate(request, body=ResetBody))["body"]
    return respond(await auth.reset_password(body.email, body.code, body.newPassword, ctx(request)))
