"""Continue with Google: POST /auth/google verifies Google's ID token, then signs in, links or creates a rider account."""
from __future__ import annotations

import pytest

from app.config import env
from app.db import db
from app.http import now
from app.services import google_auth

from .test_api import PASSWORD, register

GOOGLE = "/api/v1/auth/google"
CLIENT_ID = "1234-web.apps.googleusercontent.com"


def token_for(sub: str) -> str:
    return f"google-id-token-for-{sub}-0123456789"


@pytest.fixture
def google(monkeypatch):
    """Google sign-in switched on, with the token check faked: a token made by token_for(sub) belongs to the claims registered for sub."""
    object.__setattr__(env, "google_client_ids", (CLIENT_ID,))
    people: dict[str, dict] = {}

    def verify(token: str) -> dict:
        for sub, claims in people.items():
            if token == token_for(sub):
                return claims
        raise ValueError("Token used too late / wrong audience")

    monkeypatch.setattr(google_auth, "_verify", verify)

    def add(sub: str, email: str, *, name: str = "Gina Google", verified: bool = True) -> str:
        people[sub] = {"sub": sub, "email": email, "email_verified": verified, "name": name}
        return token_for(sub)

    yield add
    object.__setattr__(env, "google_client_ids", ())


async def sign_in(client, token):
    return await client.post(GOOGLE, json={"idToken": token})


async def test_google_is_off_until_a_client_id_is_configured(client):
    assert env.google_client_ids == ()
    res = await sign_in(client, token_for("anyone"))
    assert res.status_code == 503 and res.json()["error"]["code"] == "GOOGLE_SIGNIN_DISABLED"
    config = await client.get("/api/v1/config")
    assert config.json()["data"]["googleSignIn"] is False


async def test_public_config_says_google_is_on(client, google):
    config = await client.get("/api/v1/config")
    assert config.json()["data"]["googleSignIn"] is True


async def test_first_google_sign_in_creates_a_verified_rider_and_the_next_one_signs_in(client, google):
    token = google("sub-new-1", "gina.new@example.com")
    first = await sign_in(client, token)
    assert first.status_code == 201, first.text
    data = first.json()["data"]
    assert data["isNewUser"] is True and data["user"]["email"] == "gina.new@example.com" and data["user"]["fullName"] == "Gina Google"
    assert data["accessToken"] and data["refreshToken"]
    user = await db.user.find_unique(where={"email": "gina.new@example.com"})
    assert user.emailVerifiedAt is not None and user.role == "rider"
    assert await db.authidentity.find_first(where={"userId": user.id, "provider": "google", "subject": "sub-new-1"})
    assert await db.subscription.find_unique(where={"userId": user.id}), "a new rider gets the same subscription a signed-up one does"

    me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {data['accessToken']}"})
    assert me.status_code == 200 and me.json()["data"]["email"] == "gina.new@example.com"

    second = await sign_in(client, token)
    assert second.status_code == 200
    assert second.json()["data"]["isNewUser"] is False and second.json()["data"]["user"]["id"] == user.id
    assert await db.user.count(where={"email": "gina.new@example.com"}) == 1


async def test_a_google_only_account_has_no_usable_password(client, google):
    await sign_in(client, google("sub-nopw", "gina.nopw@example.com"))
    login = await client.post("/api/v1/auth/login", json={"email": "gina.nopw@example.com", "password": PASSWORD})
    assert login.status_code == 401 and login.json()["error"]["code"] == "INVALID_CREDENTIALS"


async def test_google_links_to_an_existing_account_whose_email_was_verified(client, google):
    email = "gina.verified@example.com"
    assert (await register(client, email)).status_code == 201
    user = await db.user.update(where={"email": email}, data={"emailVerifiedAt": now()})

    res = await sign_in(client, google("sub-verified", email))
    assert res.status_code == 200 and res.json()["data"]["user"]["id"] == user.id and res.json()["data"]["isNewUser"] is False
    assert await db.authidentity.find_first(where={"userId": user.id, "subject": "sub-verified"})
    keep = await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert keep.status_code == 200, "a verified rider keeps their password"


async def test_linking_an_unverified_account_throws_its_password_and_sessions_away(client, google):
    """Someone could have registered the owner's address with their own password first; Google must not hand them the account."""
    email = "gina.squat@example.com"
    squatter = await register(client, email)
    assert squatter.status_code == 201
    old_refresh = squatter.json()["data"]["refreshToken"]
    old_access = squatter.json()["data"]["accessToken"]
    assert (await db.user.find_unique(where={"email": email})).emailVerifiedAt is None

    res = await sign_in(client, google("sub-squat", email))
    assert res.status_code == 200, res.text

    user = await db.user.find_unique(where={"email": email})
    assert user.emailVerifiedAt is not None
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})).status_code == 401
    assert (await client.post("/api/v1/auth/refresh", json={"refreshToken": old_refresh})).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_access}"})).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {res.json()['data']['accessToken']}"})).status_code == 200


async def test_a_returning_google_user_is_found_by_google_id_even_if_the_email_changed(client, google):
    first = await sign_in(client, google("sub-moved", "gina.before@example.com"))
    google("sub-moved", "gina.after@example.com")  # the same Google account now reports a different address
    second = await sign_in(client, token_for("sub-moved"))
    assert second.status_code == 200 and second.json()["data"]["user"]["id"] == first.json()["data"]["user"]["id"]
    assert not await db.user.find_unique(where={"email": "gina.after@example.com"})


async def test_a_bad_token_is_refused(client, google):
    google("sub-real", "gina.real@example.com")
    res = await sign_in(client, "a-token-google-never-issued-0000")
    assert res.status_code == 401 and res.json()["error"]["code"] == "INVALID_GOOGLE_TOKEN"
    assert not await db.user.find_unique(where={"email": "gina.real@example.com"})


async def test_google_being_unreachable_is_a_503_not_a_bad_token(client, google, monkeypatch):
    def boom(_token):
        raise RuntimeError("Failed to retrieve certificates")
    monkeypatch.setattr(google_auth, "_verify", boom)
    res = await sign_in(client, token_for("whoever"))
    assert res.status_code == 503 and res.json()["error"]["code"] == "GOOGLE_UNAVAILABLE"


async def test_an_unverified_google_address_is_refused(client, google):
    res = await sign_in(client, google("sub-unverified", "gina.unverified@example.com", verified=False))
    assert res.status_code == 401 and res.json()["error"]["code"] == "GOOGLE_EMAIL_UNVERIFIED"
    assert not await db.user.find_unique(where={"email": "gina.unverified@example.com"})


async def test_a_suspended_account_cannot_use_google(client, google):
    email = "gina.suspended@example.com"
    await register(client, email)
    await db.user.update(where={"email": email}, data={"status": "suspended"})
    res = await sign_in(client, google("sub-suspended", email))
    assert res.status_code == 403 and res.json()["error"]["code"] == "ACCOUNT_SUSPENDED"
    assert not await db.authidentity.find_first(where={"subject": "sub-suspended"})
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})).status_code == 403, "the password was not touched"


async def test_an_admin_account_is_not_linked_or_changed_by_google(client, google):
    email = "gina.admin@example.com"
    await register(client, email)
    admin = await db.user.update(where={"email": email}, data={"role": "owner_admin"})
    res = await sign_in(client, google("sub-admin", email))
    assert res.status_code == 403 and res.json()["error"]["code"] == "WRONG_CLIENT"
    assert not await db.authidentity.find_first(where={"userId": admin.id})
    assert (await db.user.find_unique(where={"id": admin.id})).passwordHash == admin.passwordHash


async def test_deleting_the_account_removes_the_google_link(client, google):
    res = await sign_in(client, google("sub-delete", "gina.delete@example.com"))
    user_id = res.json()["data"]["user"]["id"]
    await db.user.delete(where={"id": user_id})
    assert not await db.authidentity.find_first(where={"subject": "sub-delete"})


async def test_the_google_route_needs_an_id_token(client, google):
    assert (await client.post(GOOGLE, json={})).status_code == 400
    assert (await client.post(GOOGLE, json={"idToken": "short"})).status_code == 400
