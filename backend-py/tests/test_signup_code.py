"""Sign-up with an emailed code: name + email -> 6-digit code -> password."""
from __future__ import annotations

import re
from datetime import timedelta

import pytest

from app import background
from app.config import env
from app.db import db
from app.http import now
from app.services import mailer
from app.services.mailer import EmailMessage, Mailer, Sender, templates

from .test_api import PASSWORD, register

START = "/api/v1/auth/register/start"
VERIFY = "/api/v1/auth/register/verify"
REGISTER = "/api/v1/auth/register"


class Outbox(Mailer):
    name = "outbox"

    def __init__(self):
        super().__init__(Sender("no-reply@example.com", "Routify"))
        self.sent: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> None:
        self.sent.append(message)

    def codes_for(self, email: str) -> list[str]:
        return [re.search(r"\b(\d{6})\b", m.text).group(1) for m in self.sent if m.to == email and "verification code" in m.subject]

    def code_for(self, email: str) -> str:
        return self.codes_for(email)[-1]


@pytest.fixture
async def outbox():
    # Let a previous test's welcome email finish first: it is sent in the background, after that test ends.
    await background.wait_all()
    box = Outbox()
    mailer.set_mailer_for_tests(box)
    yield box
    await background.wait_all()
    mailer.set_mailer_for_tests(None)


@pytest.fixture
def code_required():
    """Turns the sign-up code on (tests run with the console mail provider, where `auto` leaves it off)."""
    object.__setattr__(env, "SIGNUP_EMAIL_VERIFICATION", "on")
    yield
    object.__setattr__(env, "SIGNUP_EMAIL_VERIFICATION", "auto")


async def start(client, email, name="New Rider"):
    res = await client.post(START, json={"fullName": name, "email": email})
    await background.wait_all()
    return res


async def sign_up(client, email, code, password=PASSWORD, name="New Rider"):
    body = {"fullName": name, "email": email, "password": password, "confirmPassword": password}
    if code is not None:
        body["code"] = code
    return await client.post(REGISTER, json=body)


def wrong_code(code: str) -> str:
    return "000000" if code != "000000" else "111111"


async def test_full_sign_up_flow(client, outbox, code_required):
    email = "code-flow@example.com"
    res = await start(client, email)
    assert res.status_code == 200, res.text
    assert res.json()["data"] == {"verificationRequired": True, "sent": True, "expiresInMinutes": env.SIGNUP_CODE_TTL_MINUTES}
    code = outbox.code_for(email)
    assert "<" not in outbox.sent[-1].subject
    assert not await db.user.find_unique(where={"email": email}), "no account exists before the password step"

    verify = await client.post(VERIFY, json={"email": "Code-Flow@example.com", "code": code})
    assert verify.status_code == 200 and verify.json()["data"]["valid"] is True

    created = await sign_up(client, email, code)
    assert created.status_code == 201, created.text
    data = created.json()["data"]
    assert data["user"]["email"] == email and data["accessToken"] and data["refreshToken"]
    user = await db.user.find_unique(where={"email": email})
    assert user.emailVerifiedAt is not None

    await background.wait_all()
    assert any("Welcome" in m.subject for m in outbox.sent if m.to == email)
    login = await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert login.status_code == 200


async def test_the_code_is_stored_hashed_and_never_in_the_job_queue(client, outbox, code_required):
    email = "code-hashed@example.com"
    await start(client, email)
    code = outbox.code_for(email)
    row = await db.signupcode.find_first(where={"email": email}, order={"createdAt": "desc"})
    assert code not in row.codeHash
    job = await db.job.find_first(where={"type": "signup_code"}, order={"createdAt": "desc"})
    assert job.status == "done" and code not in str(job.input)


async def test_register_without_a_code_is_refused_while_a_code_is_required(client, outbox, code_required):
    res = await sign_up(client, "no-code@example.com", None)
    assert res.status_code == 400 and res.json()["error"]["code"] == "EMAIL_CODE_REQUIRED"
    assert not await db.user.find_unique(where={"email": "no-code@example.com"})


async def test_a_code_cannot_be_used_for_another_email(client, outbox, code_required):
    await start(client, "owner-of-code@example.com")
    code = outbox.code_for("owner-of-code@example.com")
    res = await sign_up(client, "someone-else@example.com", code)
    assert res.status_code == 400 and res.json()["error"]["code"] == "INVALID_SIGNUP_CODE"
    assert not await db.user.find_unique(where={"email": "someone-else@example.com"})


async def test_five_wrong_guesses_kill_the_code(client, outbox, code_required):
    email = "code-guess@example.com"
    await start(client, email)
    code = outbox.code_for(email)
    for _ in range(5):
        res = await client.post(VERIFY, json={"email": email, "code": wrong_code(code)})
        assert res.status_code == 400 and res.json()["error"]["code"] == "INVALID_SIGNUP_CODE"
    # Even the right code is dead now: the rider has to ask for a new one.
    assert (await client.post(VERIFY, json={"email": email, "code": code})).status_code == 400
    assert (await sign_up(client, email, code)).status_code == 400
    assert not await db.user.find_unique(where={"email": email})


async def test_a_new_code_replaces_the_old_one(client, outbox, code_required):
    email = "code-twice@example.com"
    await start(client, email)
    first = outbox.code_for(email)
    await start(client, email)
    second = outbox.code_for(email)
    assert len(outbox.codes_for(email)) == 2
    if first != second:  # one in a million: the same six digits twice
        assert (await sign_up(client, email, first)).status_code == 400
    assert (await sign_up(client, email, second)).status_code == 201


async def test_an_expired_code_is_refused(client, outbox, code_required):
    email = "code-expired@example.com"
    await start(client, email)
    code = outbox.code_for(email)
    await db.signupcode.update_many(where={"email": email}, data={"expiresAt": now() - timedelta(minutes=1)})
    assert (await client.post(VERIFY, json={"email": email, "code": code})).status_code == 400
    assert (await sign_up(client, email, code)).status_code == 400


async def test_a_code_works_once(client, outbox, code_required):
    email = "code-once@example.com"
    await start(client, email)
    code = outbox.code_for(email)
    assert (await sign_up(client, email, code)).status_code == 201
    # The address is taken now, and the code is spent: both ways to try again fail.
    again = await sign_up(client, email, code)
    assert again.status_code == 409 and again.json()["error"]["code"] == "EMAIL_TAKEN"
    row = await db.signupcode.find_first(where={"email": email}, order={"createdAt": "desc"})
    assert row.usedAt is not None


async def test_a_password_typo_does_not_use_up_the_code(client, outbox, code_required):
    email = "code-typo@example.com"
    await start(client, email)
    code = outbox.code_for(email)
    short = await sign_up(client, email, code, password="short1")
    assert short.status_code in (400, 422), short.text
    assert not await db.user.find_unique(where={"email": email})
    assert (await sign_up(client, email, code)).status_code == 201


async def test_start_refuses_an_address_that_already_has_an_account(client, outbox, code_required):
    email = "already-here@example.com"
    await start(client, email)
    assert (await sign_up(client, email, outbox.code_for(email))).status_code == 201
    await background.wait_all()
    outbox.sent.clear()
    res = await start(client, "Already-Here@example.com")
    assert res.status_code == 409 and res.json()["error"]["code"] == "EMAIL_TAKEN"
    assert not outbox.codes_for("already-here@example.com")


async def test_bad_input_is_rejected_before_anything_is_sent(client, outbox, code_required):
    assert (await client.post(START, json={"fullName": "A", "email": "short-name@example.com"})).status_code == 400
    assert (await client.post(START, json={"fullName": "Fine Name", "email": "not-an-email"})).status_code == 400
    assert (await client.post(VERIFY, json={"email": "x@example.com", "code": "12345"})).status_code == 400
    assert (await client.post(VERIFY, json={"email": "x@example.com", "code": "abcdef"})).status_code == 400
    assert not outbox.sent


async def test_without_email_sending_configured_sign_up_stays_one_step(client, outbox):
    """`auto` follows the mail provider: with console/disabled mail nobody is locked out waiting for a code."""
    assert env.EMAIL_PROVIDER == "console" and env.signup_needs_code is False
    res = await start(client, "no-mail@example.com")
    assert res.status_code == 200 and res.json()["data"] == {"verificationRequired": False}
    assert not outbox.sent
    assert (await client.post(VERIFY, json={"email": "no-mail@example.com", "code": "123456"})).json()["error"]["code"] == "VERIFICATION_NOT_REQUIRED"
    created = await sign_up(client, "no-mail@example.com", None)
    assert created.status_code == 201
    assert (await db.user.find_unique(where={"email": "no-mail@example.com"})).emailVerifiedAt is None


def test_the_switch_follows_the_provider_unless_forced():
    import dataclasses

    base = dataclasses.replace(env, EMAIL_PROVIDER="resend", SIGNUP_EMAIL_VERIFICATION="auto")
    assert base.signup_needs_code is True
    assert dataclasses.replace(base, EMAIL_PROVIDER="disabled").signup_needs_code is False
    assert dataclasses.replace(base, EMAIL_PROVIDER="console").signup_needs_code is False
    assert dataclasses.replace(base, EMAIL_PROVIDER="console", SIGNUP_EMAIL_VERIFICATION="on").signup_needs_code is True
    assert dataclasses.replace(base, SIGNUP_EMAIL_VERIFICATION="off").signup_needs_code is False


def test_the_email_escapes_the_name_and_keeps_the_subject_on_one_line():
    msg = templates.signup_code(to="a@example.com", name="<script>x</script>", code="123456", minutes=15, platform="Routify\nInc")
    assert "<script>" not in msg.html and "&lt;script&gt;" in msg.html
    assert "\n" not in msg.subject and "123456" in msg.text and "123456" in msg.html
