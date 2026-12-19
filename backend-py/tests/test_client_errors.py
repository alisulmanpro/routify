"""Crash / bug reports: ingest, scrubbing, dedupe, reopening, admin endpoints, summary and throttling."""
from __future__ import annotations

import json

import pytest

from app.db import db
from app.middleware import client_error_ip_limiter, client_error_user_limiter

from .test_api import make_admin, rider


@pytest.fixture(autouse=True)
async def clean_issues(client):
    await db.clienterror.delete_many()
    yield
    await db.clienterror.delete_many()


def report(**overrides):
    payload = {
        "source": "rider_app", "kind": "unhandled_error",
        "message": "TypeError: Cannot read property 'id' of undefined",
        "stack": "TypeError: Cannot read property 'id' of undefined\n  at Dashboard (src/screens/Dashboard.tsx:42:9)",
        "screen": "/dashboard", "appVersion": "1.0.0", "platform": "android", "osVersion": "15",
    }
    payload.update(overrides)
    return payload


async def test_ingest_dedupes_and_counts(client):
    body, auth = await rider(client, "issue-rider@example.com")
    first = await client.post("/api/v1/client-errors", headers=auth, json=report())
    second = await client.post("/api/v1/client-errors", headers=auth, json=report())
    assert first.status_code == 200 and second.status_code == 200
    assert first.json()["data"]["accepted"] is True

    assert await db.clienterror.count() == 1
    row = await db.clienterror.find_first()
    assert row.count == 2
    assert row.riderId == body["user"]["id"]
    assert str(row.source) == "rider_app"
    assert row.firstSeenAt <= row.lastSeenAt


async def test_scrubs_personal_data_and_secrets(client):
    _, auth = await rider(client, "scrub-rider@example.com")
    message = ("Crash for jane.doe@example.com at +353 87 123 4567\n"
               "12 Main Street, Dublin 1\ntoken=abc123secret and address: 9 Other Road")
    stack = "Error: at https://api.example.com/x?q=secret\n  at Home (D01 F5P2)"
    res = await client.post("/api/v1/client-errors", headers=auth, json=report(message=message, stack=stack))
    assert res.status_code == 200

    row = await db.clienterror.find_first()
    assert "jane.doe" not in row.message and "[email]" in row.message
    assert "1234567" not in row.message and "[phone]" in row.message
    assert "Main Street" not in row.message and "[address]" in row.message
    assert "abc123secret" not in row.message and "[redacted]" in row.message
    assert "?q=secret" not in row.stackTop and "[postcode]" in row.stackTop


async def test_resolved_issue_reopens_when_it_appears_again(client):
    admin_auth, _ = await make_admin(client, "reopen-admin@example.com")
    _, auth = await rider(client, "reopen-rider@example.com")
    await client.post("/api/v1/client-errors", headers=auth, json=report())
    row = await db.clienterror.find_first()

    patched = await client.patch(f"/api/v1/admin/issues/{row.id}", headers=admin_auth, json={"status": "resolved"})
    assert patched.status_code == 200
    assert patched.json()["data"]["status"] == "resolved"

    await client.post("/api/v1/client-errors", headers=auth, json=report())
    row = await db.clienterror.find_unique(where={"id": row.id})
    assert str(row.status) == "open"
    assert row.count == 2
    assert row.resolvedAt is None and row.resolvedBy is None


async def test_admin_issue_endpoints_require_an_admin(client):
    assert (await client.get("/api/v1/admin/issues")).status_code == 401
    _, rider_auth = await rider(client, "blocked-rider@example.com")
    assert (await client.get("/api/v1/admin/issues", headers=rider_auth)).status_code == 403

    admin_auth, _ = await make_admin(client, "issues-admin@example.com")
    assert (await client.get("/api/v1/admin/issues", headers=admin_auth)).status_code == 200


async def test_admin_status_change_and_detail(client):
    admin_auth, login = await make_admin(client, "status-admin@example.com")
    _, auth = await rider(client, "status-rider@example.com")
    await client.post("/api/v1/client-errors", headers=auth, json=report())
    row = await db.clienterror.find_first()

    detail = await client.get(f"/api/v1/admin/issues/{row.id}", headers=admin_auth)
    assert detail.status_code == 200
    assert detail.json()["data"]["message"].startswith("TypeError")

    ignored = await client.patch(f"/api/v1/admin/issues/{row.id}", headers=admin_auth, json={"status": "ignored"})
    assert ignored.json()["data"]["status"] == "ignored"
    assert ignored.json()["data"]["resolvedAt"] is None

    resolved = await client.patch(f"/api/v1/admin/issues/{row.id}", headers=admin_auth, json={"status": "resolved"})
    data = resolved.json()["data"]
    assert data["status"] == "resolved"
    assert data["resolvedAt"] is not None
    assert data["resolvedBy"] == login.json()["data"]["user"]["id"]


async def test_summary_counts_and_mark_seen(client):
    admin_auth, _ = await make_admin(client, "summary-admin@example.com")
    for suffix in ("alpha", "beta"):
        await client.post("/api/v1/client-errors", json=report(message=f"Boom {suffix}"))

    summary = (await client.get("/api/v1/admin/issues/summary", headers=admin_auth)).json()["data"]
    assert summary["open"] == 2
    assert summary["newSinceLastSeen"] == 2
    assert summary["last24h"] == 2

    seen = await client.post("/api/v1/admin/issues/mark-seen", headers=admin_auth)
    assert seen.status_code == 200 and seen.json()["data"]["count"] == 2
    summary = (await client.get("/api/v1/admin/issues/summary", headers=admin_auth)).json()["data"]
    assert summary["newSinceLastSeen"] == 0

    await client.post("/api/v1/client-errors", json=report(message="Brand new"))
    summary = (await client.get("/api/v1/admin/issues/summary", headers=admin_auth)).json()["data"]
    assert summary["open"] == 3 and summary["newSinceLastSeen"] == 1


async def test_admin_list_filters_status_source_and_search(client):
    admin_auth, _ = await make_admin(client, "filter-admin@example.com")
    _, rider_auth = await rider(client, "filter-rider@example.com")
    await client.post("/api/v1/client-errors", headers=rider_auth, json=report(message="Rider crash unique-marker"))
    await client.post("/api/v1/client-errors", json=report(source="admin_web", message="Admin crash unique-marker"))

    rider_only = (await client.get("/api/v1/admin/issues", headers=admin_auth, params={"source": "rider_app"})).json()
    assert rider_only["meta"]["total"] == 1
    searched = (await client.get("/api/v1/admin/issues", headers=admin_auth, params={"search": "Admin crash"})).json()
    assert searched["meta"]["total"] == 1 and searched["data"][0]["source"] == "admin_web"


async def test_rate_limit_drops_reports_without_failing(client):
    saved = (client_error_ip_limiter.enforce, client_error_ip_limiter.limit)
    try:
        client_error_ip_limiter.enforce, client_error_ip_limiter.limit = True, 1
        first = await client.post("/api/v1/client-errors", json=report(message="one"))
        second = await client.post("/api/v1/client-errors", json=report(message="two"))
        assert first.status_code == 200 and second.status_code == 200
        assert first.json()["data"].get("throttled") is None
        assert second.json()["data"]["throttled"] is True
        assert await db.clienterror.count() == 1
    finally:
        client_error_ip_limiter.enforce, client_error_ip_limiter.limit = saved


async def test_per_user_rate_limit(client):
    _, auth = await rider(client, "limited-rider@example.com")
    saved = (client_error_user_limiter.enforce, client_error_user_limiter.limit)
    try:
        client_error_user_limiter.enforce, client_error_user_limiter.limit = True, 1
        await client.post("/api/v1/client-errors", headers=auth, json=report(message="first"))
        blocked = await client.post("/api/v1/client-errors", headers=auth, json=report(message="second"))
        assert blocked.status_code == 200 and blocked.json()["data"]["throttled"] is True
        assert await db.clienterror.count() == 1
    finally:
        client_error_user_limiter.enforce, client_error_user_limiter.limit = saved


async def test_body_size_limit_is_enforced(client):
    big = json.dumps(report(message="x" * 20_000))
    res = await client.post("/api/v1/client-errors", content=big, headers={"content-type": "application/json"})
    assert res.status_code == 413
    assert await db.clienterror.count() == 0
