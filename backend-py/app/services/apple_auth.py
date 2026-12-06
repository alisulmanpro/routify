"""Checks the identity token the iOS app gets from Sign in with Apple.

App Store guideline 4.8: an iOS app that offers Google sign-in must also offer Sign in with Apple, so this sits next to
google_auth.py and gives auth_service the same kind of claims.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

import jwt

from ..config import env
from ..errors import AppError, unauthorized
from ..logger import log

APPLE_ISSUER = "https://appleid.apple.com"
APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys"

# PyJWKClient keeps Apple's public keys in memory and fetches them again only for a key id it has not seen.
_keys: jwt.PyJWKClient | None = None


def _key_client() -> jwt.PyJWKClient:
    global _keys
    _keys = _keys or jwt.PyJWKClient(APPLE_KEYS_URL, cache_keys=True, lifespan=6 * 3600, timeout=10)
    return _keys


def _verify(token: str) -> dict[str, Any]:
    # Raises jwt.PyJWKClientError when Apple's keys cannot be fetched, jwt.InvalidTokenError when the token is bad.
    signing_key = _key_client().get_signing_key_from_jwt(token)
    # Checks the signature, the expiry, the issuer and that the token was made for OUR app (its bundle id), so a token Apple
    # issued to some other app is refused.
    return jwt.decode(token, signing_key.key, algorithms=["RS256"], audience=list(env.apple_signin_client_ids), issuer=APPLE_ISSUER,
                      options={"require": ["exp", "iat", "iss", "aud", "sub"]})


def _is_true(value: Any) -> bool:
    # Apple has sent these flags both as JSON booleans and as the strings "true" / "false".
    return value is True or (isinstance(value, str) and value.lower() == "true")


async def verify_apple_token(token: str) -> dict[str, str]:
    """Returns the Apple account behind a valid identity token: `sub` (Apple's permanent user id), `email` ("" when the
    token carries none) and `name` (always "": Apple never puts the name in the token; the app sends it on first sign-in)."""
    if not env.apple_signin_enabled:
        raise AppError(503, "APPLE_SIGNIN_DISABLED", "Sign in with Apple is not available right now. Please use your email and password.")
    try:
        claims = await asyncio.to_thread(_verify, token)
    except jwt.PyJWKClientError as error:
        # Includes "no key with this id", which a forged token also produces; Apple being unreachable is the usual cause.
        log(logging.WARNING, "Apple token check failed", error=type(error).__name__)
        raise AppError(503, "APPLE_UNAVAILABLE", "Could not reach Apple. Please try again in a moment.") from None
    except (jwt.InvalidTokenError, ValueError):
        raise unauthorized("Sign in with Apple failed. Please try again.", "INVALID_APPLE_TOKEN") from None
    sub = claims.get("sub")
    if not sub:
        raise unauthorized("Sign in with Apple failed. Please try again.", "INVALID_APPLE_TOKEN")
    email = str(claims.get("email") or "").strip().lower()
    # Apple verifies every address it hands out (including its private relay ones), but only a verified one may be matched
    # to an account, or anyone could claim someone else's email.
    if email and not _is_true(claims.get("email_verified")):
        raise unauthorized("Your Apple ID email address is not verified.", "APPLE_EMAIL_UNVERIFIED")
    return {"sub": str(sub), "email": email, "name": ""}
