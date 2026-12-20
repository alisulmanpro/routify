"""Week and month PDF reports (POST /reports/range)."""
from __future__ import annotations

from app.db import db

from .test_api import rider
from .test_v2 import item


async def test_range_report_needs_deliveries_and_a_sane_period(client):
    _, auth = await rider(client, "range-empty@example.com")

    empty = await client.post("/api/v1/reports/range", headers=auth, json={"start": "2026-12-07", "end": "2026-12-13"})
    assert empty.status_code == 422, empty.text
    assert empty.json()["error"]["code"] == "NO_DELIVERIES"
    assert "no deliveries" in empty.json()["error"]["message"]

    backwards = await client.post("/api/v1/reports/range", headers=auth, json={"start": "2026-12-13", "end": "2026-12-07"})
    assert backwards.status_code == 422 and backwards.json()["error"]["code"] == "INVALID_PERIOD"
    too_long = await client.post("/api/v1/reports/range", headers=auth, json={"start": "2026-01-01", "end": "2026-12-31"})
    assert too_long.status_code == 422 and too_long.json()["error"]["code"] == "INVALID_PERIOD"


async def test_range_report_returns_a_pdf_link_for_the_riders_own_stops(client):
    body, auth = await rider(client, "range-ok@example.com")
    made = await client.post("/api/v2/deliveries/batch", headers=auth, json={"items": [{**item(0), "serviceDate": "2026-12-09"}]})
    assert made.status_code == 201, made.text

    res = await client.post("/api/v1/reports/range", headers=auth, json={"start": "2026-12-07", "end": "2026-12-13"})
    assert res.status_code == 201, res.text
    data = res.json()["data"]
    assert data["summary"]["total"] == 1 and data["viewUrl"] and data["downloadUrl"]
    pdf = await client.get(data["viewUrl"])
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
    # Range PDFs are not listed in the database; remove the file so other tests that compare reports on disk to the database stay true.
    from app.services import storage_service as storage
    await storage.remove(data["viewUrl"].split("/api/v1/files/", 1)[1].split("?", 1)[0])

    # Another rider's stops are not in this rider's report.
    _, other = await rider(client, "range-other@example.com")
    nothing = await client.post("/api/v1/reports/range", headers=other, json={"start": "2026-12-07", "end": "2026-12-13"})
    assert nothing.status_code == 422
    assert await db.delivery.count(where={"riderId": body["user"]["id"]}) == 1
