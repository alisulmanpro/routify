"""Sign in with Apple: POST /auth/apple verifies Apple's identity token, then signs in, links or creates a rider account.

The token check runs for real (PyJWT, RS256) against a key made here; only fetching Apple's public keys is faked."""
from __future__ import annotations

import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app.config import env
from app.db import db
from app.http import now
from app.services import apple_auth

from .test_api import PASSWORD, register

APPLE = "/api/v1/auth/apple"
BUNDLE_ID = "com.azaan890.routify"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def apple_token(sub: str, email: str | None = None, *, verified: object = "true", aud: str = BUNDLE_ID,
                iss: str = apple_auth.APPLE_ISSUER, expires_in: int = 600, key=KEY) -> str:
    claims: dict = {"iss": iss, "aud": aud, "sub": sub, "iat": int(time.time()), "exp": int(time.time()) + expires_in}
    if email is not None:
        claims |= {"email": email, "email_verified": verified, "is_private_email": "false"}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test-key"})


class FakeKeys:
    def __init__(self, fail: bool = False):
        self.fail = fail

    def get_signing_key_from_jwt(self, _token: str):
        if self.fail:
            raise jwt.PyJWKClientError("Fail to fetch data from the url")
        return SimpleNamespace(key=KEY.public_key())


@pytest.fixture
def apple(monkeypatch):
    object.__setattr__(env, "apple_signin_client_ids", (BUNDLE_ID,))
    keys = FakeKeys()
    monkeypatch.setattr(apple_auth, "_key_client", lambda: keys)
    yield keys
    object.__setattr__(env, "apple_signin_client_ids", ())


async def sign_in(client, token, full_name=None):
    body = {"idToken": token} | ({"fullName": full_name} if full_name is not None else {})
    return await client.post(APPLE, json=body)


async def test_apple_is_off_until_a_bundle_id_is_configured(client):
    assert env.apple_signin_client_ids == ()
    res = await sign_in(client, apple_token("anyone", "a@example.com"))
    assert res.status_code == 503 and res.json()["error"]["code"] == "APPLE_SIGNIN_DISABLED"
    assert (await client.get("/api/v1/config")).json()["data"]["appleSignIn"] is False


async def test_public_config_says_apple_is_on(client, apple):
    assert (await client.get("/api/v1/config")).json()["data"]["appleSignIn"] is True


async def test_first_apple_sign_in_creates_a_rider_with_the_name_the_app_sent(client, apple):
    first = await sign_in(client, apple_token("apple-new", "ava.new@privaterelay.appleid.com"), "Ava Apple")
    assert first.status_code == 201, first.text
    data = first.json()["data"]
    assert data["isNewUser"] is True and data["user"]["fullName"] == "Ava Apple" and data["accessToken"] and data["refreshToken"]
    user = await db.user.find_unique(where={"email": "ava.new@privaterelay.appleid.com"})
    assert user.emailVerifiedAt is not None and user.role == "rider"
    assert await db.authidentity.find_first(where={"userId": user.id, "provider": "apple", "subject": "apple-new"})

    # Later sign-ins carry no name and may carry no email: the Apple user id finds the account.
    second = await sign_in(client, apple_token("apple-new"))
    assert second.status_code == 200 and second.json()["data"]["user"]["id"] == user.id
    assert second.json()["data"]["user"]["fullName"] == "Ava Apple"


async def test_without_a_name_the_email_is_used(client, apple):
    res = await sign_in(client, apple_token("apple-noname", "ava.noname@example.com"))
    assert res.status_code == 201 and res.json()["data"]["user"]["fullName"] == "ava.noname"


async def test_a_boolean_email_verified_is_accepted(client, apple):
    res = await sign_in(client, apple_token("apple-bool", "ava.bool@example.com", verified=True))
    assert res.status_code == 201, res.text


async def test_apple_links_to_an_existing_verified_account(client, apple):
    email = "ava.verified@example.com"
    assert (await register(client, email)).status_code == 201
    user = await db.user.update(where={"email": email}, data={"emailVerifiedAt": now()})
    res = await sign_in(client, apple_token("apple-verified", email))
    assert res.status_code == 200 and res.json()["data"]["user"]["id"] == user.id
    assert await db.authidentity.find_first(where={"userId": user.id, "provider": "apple"})
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})).status_code == 200


async def test_linking_an_unverified_account_throws_its_password_away(client, apple):
    email = "ava.squat@example.com"
    assert (await register(client, email)).status_code == 201
    res = await sign_in(client, apple_token("apple-squat", email))
    assert res.status_code == 200, res.text
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})).status_code == 401


async def test_a_first_sign_in_without_an_email_is_refused(client, apple):
    res = await sign_in(client, apple_token("apple-hidden"))
    assert res.status_code == 401 and res.json()["error"]["code"] == "APPLE_NO_EMAIL"
    assert not await db.authidentity.find_first(where={"subject": "apple-hidden"})


async def test_an_unverified_apple_email_is_refused(client, apple):
    res = await sign_in(client, apple_token("apple-unverified", "ava.unverified@example.com", verified="false"))
    assert res.status_code == 401 and res.json()["error"]["code"] == "APPLE_EMAIL_UNVERIFIED"


@pytest.mark.parametrize("token", [
    apple_token("apple-x", "x@example.com", aud="com.someone.else"),
    apple_token("apple-x", "x@example.com", iss="https://evil.example.com"),
    apple_token("apple-x", "x@example.com", expires_in=-60),
    apple_token("apple-x", "x@example.com", key=OTHER_KEY),
    "not-a-jwt-at-all-0123456789",
])
async def test_a_bad_token_is_refused(client, apple, token):
    res = await sign_in(client, token)
    assert res.status_code == 401 and res.json()["error"]["code"] == "INVALID_APPLE_TOKEN"
    assert not await db.user.find_unique(where={"email": "x@example.com"})


async def test_apple_being_unreachable_is_a_503(client, apple):
    apple.fail = True
    res = await sign_in(client, apple_token("apple-down", "down@example.com"))
    assert res.status_code == 503 and res.json()["error"]["code"] == "APPLE_UNAVAILABLE"


async def test_a_suspended_account_cannot_use_apple(client, apple):
    email = "ava.suspended@example.com"
    await register(client, email)
    await db.user.update(where={"email": email}, data={"status": "suspended"})
    res = await sign_in(client, apple_token("apple-suspended", email))
    assert res.status_code == 403 and res.json()["error"]["code"] == "ACCOUNT_SUSPENDED"


async def test_the_apple_route_needs_an_id_token(client, apple):
    assert (await client.post(APPLE, json={})).status_code == 400
    assert (await client.post(APPLE, json={"idToken": "short"})).status_code == 400
