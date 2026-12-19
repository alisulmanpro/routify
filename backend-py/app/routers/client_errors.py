"""POST /client-errors: crash and bug reports from the rider app and the admin console.

The endpoint is deliberately forgiving. A missing/invalid field, an expired token, a throttled caller or a database
problem all still answer success (the report may be dropped), so a broken error reporter can never create more errors.
"""
from __future__ import annotations

import json
import logging

from fastapi import APIRouter, Request

from ..auth import authenticate
from ..errors import AppError
from ..http import respond
from ..logger import log
from ..middleware import client_error_ip_limiter, client_error_user_limiter
from ..services import client_errors

router = APIRouter(prefix="/client-errors")


async def _optional_actor(request: Request) -> dict | None:
    """The signed-in user when a usable bearer token is present; otherwise anonymous. Never raises."""
    if not request.headers.get("authorization"):
        return None
    try:
        return await authenticate(request)
    except Exception:  # noqa: BLE001 - a bad/expired token must not block an error report
        return None


@router.post("")
async def report_client_error(request: Request):
    actor = await _optional_actor(request)
    rider = actor if actor and actor.get("role") == "rider" else None

    try:
        await client_error_ip_limiter.check(request.state.ip)
        if rider:
            await client_error_user_limiter.check(rider["id"])
    except AppError as error:
        if error.code == "RATE_LIMITED":
            # Silently drop it: the app's reporter ignores answers and must not retry in a loop.
            return respond({"accepted": True, "throttled": True})
        raise

    payload: dict = {}
    try:
        raw = await request.body()
        parsed = json.loads(raw) if raw.strip() else {}
        if isinstance(parsed, dict):
            payload = parsed
    except (ValueError, RecursionError):
        payload = {}

    try:
        await client_errors.ingest(payload, rider["id"] if rider else None)
    except Exception:  # noqa: BLE001 - storing a report must never fail the caller
        log(logging.ERROR, "Could not store a client error report", exc_info=True)
    return respond({"accepted": True})
