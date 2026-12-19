"""Client crash / bug reports (rider app and admin web).

Reports are untrusted: every field is scrubbed (emails, phone numbers, addresses, tokens, URL query strings) and
truncated before it is stored. The same fingerprint -- sha256(source + normalised message + top stack frame) -- bumps
`count` and `lastSeenAt` instead of adding another row; a resolved issue that appears again reopens as open.

Ingest must never fail loudly: the router catches every exception and still answers success, because an error reporter
that throws would create more errors.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from datetime import timedelta
from typing import Any

from prisma.errors import UniqueViolationError

from ..config import env
from ..db import db
from ..errors import not_found
from ..http import now, page_meta, paginate
from ..ids import is_object_id, new_id
from ..logger import log
from ..validation import contains_text
from . import jobs

SOURCES = ("rider_app", "admin_web")
KINDS = ("render_crash", "unhandled_error", "api_error", "manual")

MAX_MESSAGE = 500
MAX_STACK = 2000
MAX_SCREEN = 200
MAX_APP_VERSION = 40
MAX_PLATFORM = 40
MAX_OS = 80
MAX_UPDATE_ID = 64

# --- scrubbing ---------------------------------------------------------------------------------------------------------

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_SECRET_FIELD_RE = re.compile(
    r"(?i)([\"']?\b(?:password|passcode|token|access[_-]?token|refresh[_-]?token|authorization|api[_-]?key|secret|address)\b[\"']?\s*[:=]\s*)"
    r"([^\n,;}]{1,200})"
)
_BEARER_RE = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{8,}")
_URL_RE = re.compile(r"(https?://[^\s?#]+)(?:\?[^\s#]*)?(?:#[^\s]*)?")
_EMAIL_RE = re.compile(r"(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b")
# Spaces and tabs only, never a newline: one number on a line must not swallow the start of the next line.
_PHONE_RE = re.compile(r"(?<![\w])\+?\d[\d \t().-]{5,}\d(?![\w])")
_EIRCODE_RE = re.compile(r"(?i)\b[A-Z]\d{2}\s?[A-Z0-9]{4}\b")
_STREET_RE = re.compile(
    r"(?i)\b\d{1,5}\s+[^\n]{0,120}?\b(?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|ln\.?|drive|dr\.?|court|ct\.?"
    r"|way|place|pl\.?|terrace|ter\.?|close|crescent|cres\.?|boulevard|blvd\.?|highway|hwy\.?|square|sq\.?|park)\b\.?"
    r"[^\n]{0,80}"
)
_LONG_TOKEN_RE = re.compile(r"\b(?:eyJ[\w-]*\.[\w-]+\.[\w-]+|[A-Fa-f0-9]{32,}|[A-Za-z0-9_-]{40,})\b")

_UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.IGNORECASE)
_HEX_ID_RE = re.compile(r"\b[0-9a-f]{24}\b", re.IGNORECASE)
_NUMBER_RE = re.compile(r"\b\d+\b")
_SPACE_RE = re.compile(r"\s+")


def _phone(match: re.Match[str]) -> str:
    """Only redact when the run really has a phone's worth of digits (not "1.2.3")."""
    return "[phone]" if len(re.sub(r"\D", "", match.group(0))) >= 7 else match.group(0)


def scrub_text(value: Any, limit: int) -> str | None:
    """Remove personal data and secrets, then cap the length. Never raises."""
    if not isinstance(value, str):
        return None
    text = _CONTROL_RE.sub("", value.replace("\x00", "")).replace("\r\n", "\n").replace("\r", "\n")
    text = _SECRET_FIELD_RE.sub(lambda m: f"{m.group(1)}[redacted]", text)
    text = _BEARER_RE.sub("Bearer [redacted]", text)
    text = _URL_RE.sub(lambda m: m.group(1), text)
    text = _EMAIL_RE.sub("[email]", text)
    text = _PHONE_RE.sub(_phone, text)
    text = _EIRCODE_RE.sub("[postcode]", text)
    text = _STREET_RE.sub("[address]", text)
    text = _LONG_TOKEN_RE.sub("[token]", text)
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    return text[:limit].strip() or None


def _squash(text: str | None) -> str | None:
    return _SPACE_RE.sub(" ", text).strip() if text else None


def _normalise(text: str | None) -> str:
    """Stable form for the fingerprint: lowercase, ids and numbers masked, whitespace collapsed."""
    value = (text or "").lower()
    value = _UUID_RE.sub(":id", value)
    value = _HEX_ID_RE.sub(":id", value)
    value = _NUMBER_RE.sub("#", value)
    return _SPACE_RE.sub(" ", value).strip()


def top_frame(stack: str | None) -> str:
    for line in (stack or "").splitlines():
        if line.strip():
            return line.strip()
    return ""


def fingerprint(source: str, message: str, stack: str | None) -> str:
    raw = f"{source}\n{_normalise(message)}\n{_normalise(top_frame(stack))}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _text(payload: dict, *keys: str, limit: int) -> str | None:
    for key in keys:
        value = payload.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = str(value)
        if isinstance(value, str) and value.strip():
            return scrub_text(value, limit)
    return None


# --- ingest ------------------------------------------------------------------------------------------------------------

async def ingest(payload: dict, rider_id: str | None = None) -> dict:
    """Store one report. `rider_id` comes from the bearer token, never from the body."""
    source = payload.get("source")
    source = source if source in SOURCES else ("rider_app" if rider_id else "admin_web")
    kind = payload.get("kind")
    kind = kind if kind in KINDS else "unhandled_error"

    message = _squash(_text(payload, "message", "error", limit=MAX_MESSAGE)) or "Unknown client error"
    stack = _text(payload, "stack", "stackTop", limit=MAX_STACK)
    values = {
        "source": source,
        "kind": kind,
        "message": message,
        "stackTop": stack,
        "screen": _text(payload, "screen", "route", limit=MAX_SCREEN),
        "appVersion": _text(payload, "appVersion", limit=MAX_APP_VERSION),
        "platform": _text(payload, "platform", limit=MAX_PLATFORM),
        "osVersion": _text(payload, "osVersion", limit=MAX_OS),
        "updateId": _text(payload, "updateId", limit=MAX_UPDATE_ID),
        "riderId": rider_id if rider_id and is_object_id(rider_id) else None,
    }
    fp = fingerprint(source, message, stack)
    created = await _store(fp, values)
    if created and env.ALERT_WEBHOOK_URL:
        await _alert(fp, values)
    return {"fingerprint": fp, "created": created}


async def _store(fp: str, values: dict) -> bool:
    """(Re)use the row for this fingerprint. True when it is brand new."""
    at = now()
    existing = await db.clienterror.find_unique(where={"fingerprint": fp})
    if existing:
        await _bump(existing, values, at)
        return False
    try:
        await db.clienterror.create(data={"id": new_id(), "fingerprint": fp, **values, "firstSeenAt": at, "lastSeenAt": at})
        return True
    except UniqueViolationError:
        # Two phones reported the same bug at once: the other request created the row first.
        existing = await db.clienterror.find_unique(where={"fingerprint": fp})
        if existing:
            await _bump(existing, values, at)
            return False
        raise


async def _bump(existing: Any, values: dict, at) -> None:
    data: dict[str, Any] = {
        "count": {"increment": 1},
        "lastSeenAt": at,
        # A fresh occurrence is unread again, even if this issue was seen before.
        "seenAt": None,
        "seenBy": None,
    }
    # Keep the newest non-empty metadata (an older app version can still be the reporter).
    for key in ("message", "stackTop", "screen", "appVersion", "platform", "osVersion", "updateId", "riderId"):
        if values.get(key):
            data[key] = values[key]
    if str(existing.status) == "resolved":
        data.update({"status": "open", "resolvedAt": None, "resolvedBy": None})
    await db.clienterror.update(where={"id": existing.id}, data=data)


async def _alert(fp: str, values: dict) -> None:
    """One Slack-compatible notice per fingerprint per hour, through the worker's alert job."""
    try:
        hour = f"{now():%Y-%m-%dT%H}"
        key = f"client-error:{hour}:{fp[:24]}"
        where = values.get("screen") or "unknown screen"
        text = (f"[routify {env.NODE_ENV}] New {values['source']} error ({values['kind']}) on {where}: "
                f"{values['message'][:300]}")
        await jobs.schedule_once("alert_notice", key, {"text": text})
    except Exception:  # noqa: BLE001 - an alert failure must not lose the report
        log(logging.ERROR, "Could not queue a client-error alert", exc_info=True)


# --- admin ------------------------------------------------------------------------------------------------------------

def serialize(row: Any, rider_name: str | None = None) -> dict:
    return {
        "id": row.id, "fingerprint": row.fingerprint, "source": str(row.source), "kind": str(row.kind),
        "message": row.message, "stackTop": row.stackTop, "screen": row.screen, "appVersion": row.appVersion,
        "platform": row.platform, "osVersion": row.osVersion, "updateId": row.updateId,
        "riderId": row.riderId, "riderName": rider_name, "count": row.count,
        "firstSeenAt": row.firstSeenAt, "lastSeenAt": row.lastSeenAt, "status": str(row.status),
        "resolvedAt": row.resolvedAt, "resolvedBy": row.resolvedBy, "seenAt": row.seenAt, "seenBy": row.seenBy,
    }


async def _rider_names(ids: list[str]) -> dict[str, str]:
    unique = list(dict.fromkeys(i for i in ids if i))
    if not unique:
        return {}
    return {u.id: u.fullName for u in await db.user.find_many(where={"id": {"in": unique}})}


async def list_issues(q: dict) -> tuple[list[dict], dict]:
    page, limit, skip = paginate(q)
    where: dict[str, Any] = {}
    if q.get("status"):
        where["status"] = q["status"]
    if q.get("source"):
        where["source"] = q["source"]
    if q.get("search"):
        term = q["search"]
        where["OR"] = [{"message": contains_text(term)}, {"screen": contains_text(term)},
                       {"fingerprint": contains_text(term)}, {"appVersion": contains_text(term)}]
    rows, total = await asyncio.gather(
        db.clienterror.find_many(where=where, order=[{"lastSeenAt": "desc"}, {"id": "desc"}], skip=skip, take=limit),
        db.clienterror.count(where=where),
    )
    names = await _rider_names([r.riderId for r in rows])
    return [serialize(r, names.get(r.riderId)) for r in rows], page_meta(page, limit, total)


async def get_issue(issue_id: str) -> dict:
    row = await db.clienterror.find_unique(where={"id": issue_id})
    if not row:
        raise not_found("Issue")
    names = await _rider_names([row.riderId]) if row.riderId else {}
    return serialize(row, names.get(row.riderId))


async def set_status(issue_id: str, status: str, actor_id: str) -> dict:
    row = await db.clienterror.find_unique(where={"id": issue_id})
    if not row:
        raise not_found("Issue")
    at = now()
    data: dict[str, Any] = {"status": status, "seenAt": at, "seenBy": actor_id}
    if status == "resolved":
        data.update({"resolvedAt": at, "resolvedBy": actor_id})
    else:
        data.update({"resolvedAt": None, "resolvedBy": None})
    row = await db.clienterror.update(where={"id": issue_id}, data=data)
    names = await _rider_names([row.riderId]) if row.riderId else {}
    return serialize(row, names.get(row.riderId))


async def mark_seen(actor_id: str) -> dict:
    at = now()
    count = await db.clienterror.update_many(where={"seenAt": None}, data={"seenAt": at, "seenBy": actor_id})
    return {"count": count, "seenAt": at}


async def summary() -> dict:
    since = now() - timedelta(hours=24)
    open_count, unread, last_24h = await asyncio.gather(
        db.clienterror.count(where={"status": "open"}),
        db.clienterror.count(where={"status": "open", "seenAt": None}),
        db.clienterror.count(where={"lastSeenAt": {"gte": since}}),
    )
    return {"open": open_count, "newSinceLastSeen": unread, "last24h": last_24h}


async def cleanup() -> int:
    """Delete resolved issues after the retention window (called by the hourly maintenance job)."""
    return await db.clienterror.delete_many(where={"status": "resolved", "resolvedAt": {"lt": now() - timedelta(days=90)}})
