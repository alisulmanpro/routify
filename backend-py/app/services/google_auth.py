"""Checks the Google ID token the app gets from Google Sign-In ("Continue with Google")."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from ..config import env
from ..errors import AppError, unauthorized
from ..logger import log


def _verify(token: str) -> dict[str, Any]:
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    # Checks the signature (Google's published keys), the expiry, the issuer (accounts.google.com) and that the token was
    # issued for one of OUR OAuth clients, so a token Google made for some other app is refused.
    return id_token.verify_oauth2_token(token, Request(), list(env.google_client_ids))


async def verify_google_token(token: str) -> dict[str, str]:
    """Returns the Google account behind a valid ID token: `sub` (Google's permanent user id), `email` and `name`."""
    if not env.google_signin_enabled:
        raise AppError(503, "GOOGLE_SIGNIN_DISABLED", "Google sign-in is not available right now. Please use your email and password.")
    try:
        claims = await asyncio.to_thread(_verify, token)
    except ValueError:
        raise unauthorized("Google sign-in failed. Please try again.", "INVALID_GOOGLE_TOKEN") from None
    except Exception as error:  # noqa: BLE001 - most likely Google's key endpoint could not be reached
        log(logging.WARNING, "Google token check failed", error=type(error).__name__)
        raise AppError(503, "GOOGLE_UNAVAILABLE", "Could not reach Google. Please try again in a moment.") from None
    sub, email = claims.get("sub"), claims.get("email")
    if not sub or not email:
        raise unauthorized("Google did not share an email address for this account.", "INVALID_GOOGLE_TOKEN")
    # Only an address Google itself verified may be matched to an account, or anyone could claim someone else's email.
    if claims.get("email_verified") is not True:
        raise unauthorized("Your Google email address is not verified.", "GOOGLE_EMAIL_UNVERIFIED")
    return {"sub": str(sub), "email": str(email).lower(), "name": str(claims.get("name") or "").strip()}
