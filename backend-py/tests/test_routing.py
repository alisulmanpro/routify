"""Phase 6b: providers (VROOM / built-in planner), the optimise job, fallbacks, no 60-point cap on our OSRM."""
from __future__ import annotations

import asyncio
import dataclasses

from app.db import db
from app.services import optimizer, routing_service

from .test_api import rider
from .test_v2 import item, route_with_stops


async def wait_for_job(client, auth, job_id: str) -> dict:
    for _ in range(200):
        job = (await client.get(f"/api/v2/jobs/{job_id}", headers=auth)).json()["data"]
        if job["status"] in ("done", "failed"):
            return job
        await asyncio.sleep(0.05)
    raise AssertionError("job did not finish")


async def plan_jobs_of(rider_id: str) -> int:
    return await db.job.count(where={"riderId": rider_id, "type": "plan"})


async def test_optimise_is_a_background_job_the_app_polls(client):
    _, auth = await rider(client, "p6-job@example.com")
    built = await route_with_stops(client, auth, 15)
    queued = await client.post(f"/api/v2/routes/{built['id']}/optimize", headers=auth, json={"origin": {"latitude": 53.32, "longitude": -6.28}})
    assert queued.status_code == 202, queued.text
    job = queued.json()["data"]
    assert job["type"] == "optimize_route" and job["status"] in ("queued", "running", "done")
    # Asking again while it waits returns the same job (no second optimisation).
    again = await client.post(f"/api/v2/routes/{built['id']}/optimize", headers=auth, json={})
    assert again.json()["data"]["id"] == job["id"] or again.status_code == 202

    done = await wait_for_job(client, auth, job["id"])
    assert done["status"] == "done" and done["result"]["routeId"] == built["id"] and done["result"]["stops"] == 15
    route = (await client.get(f"/api/v2/routes/{built['id']}", headers=auth)).json()["data"]
    assert route["origin"] == {"latitude": 53.32, "longitude": -6.28}

    _, stranger = await rider(client, "p6-job-stranger@example.com")
    assert (await client.get(f"/api/v2/jobs/{job['id']}", headers=stranger)).status_code == 404
    assert (await client.post(f"/api/v2/routes/{built['id']}/optimize", headers=stranger, json={})).status_code == 404


async def test_vroom_orders_the_route_and_the_api_only_waits_on_http(client, monkeypatch):
    body, auth = await rider(client, "p6-vroom@example.com")
    seen = {}

    async def fake_vroom(request: dict) -> dict:
        seen["request"] = request
        # VROOM's answer: the jobs in reverse order, cumulative road distance/time per step.
        jobs = list(reversed(request["jobs"]))
        steps = [{"type": "start"}] + [{"type": "job", "id": j["id"], "distance": 900 * (k + 1), "duration": 180 * (k + 1)} for k, j in enumerate(jobs)]
        return {"code": 0, "routes": [{"steps": steps}], "unassigned": []}

    monkeypatch.setattr(optimizer, "_vroom_url", lambda: "http://vroom.test")
    monkeypatch.setattr(optimizer, "_post_vroom", fake_vroom)
    created = (await client.post("/api/v2/deliveries/batch", headers=auth, json={"items": [item(i) for i in range(20)]})).json()["data"]["stops"]
    res = await client.post("/api/v1/routes/build", headers=auth, json={"deliveryIds": [s["id"] for s in created]})
    assert res.status_code == 201, res.text
    route = res.json()["data"]
    assert route["optimization"] == "road" and route["distanceKm"] == 18.0
    sent = [j["id"] for j in seen["request"]["jobs"]]
    assert [s["delivery"]["id"] for s in route["stops"]][:2] == [created[sent[-1]]["id"], created[sent[-2]]["id"]]
    assert seen["request"]["vehicles"][0]["profile"] == "bike" and seen["request"]["options"]["g"] is True
    assert await plan_jobs_of(body["user"]["id"]) == 0, "VROOM answered: no planning job"


async def test_when_vroom_is_down_the_built_in_planner_runs_in_the_worker(client, monkeypatch):
    body, auth = await rider(client, "p6-vroom-down@example.com")
    # A VROOM address nothing listens on.
    monkeypatch.setattr(optimizer, "_vroom_url", lambda: "http://127.0.0.1:9")
    built = await route_with_stops(client, auth, 20, start=False)
    assert built["optimization"] == "straight_line" and len(built["stops"]) == 20
    # The 20-stop plan was done by the worker (a "plan" job), not in the API process.
    assert await plan_jobs_of(body["user"]["id"]) == 1
    assert (await db.job.find_first(where={"riderId": body["user"]["id"], "type": "plan"})).status == "done"


async def test_when_osrm_is_down_too_planning_falls_back_to_straight_lines(client, monkeypatch):
    _, auth = await rider(client, "p6-osrm-down@example.com")

    async def osrm_down(points):
        raise ConnectionError("OSRM is down")

    monkeypatch.setattr(optimizer, "_vroom_url", lambda: "")
    routing_service.set_matrix_for_tests(osrm_down)
    try:
        built = await route_with_stops(client, auth, 12, start=False)
        assert built["optimization"] == "straight_line" and len(built["stops"]) == 12
    finally:
        routing_service.set_matrix_for_tests()


async def test_tiny_routes_are_planned_inline(client, monkeypatch):
    body, auth = await rider(client, "p6-inline@example.com")
    monkeypatch.setattr(optimizer, "_vroom_url", lambda: "")
    await route_with_stops(client, auth, 5, start=False)
    assert await plan_jobs_of(body["user"]["id"]) == 0


async def test_our_osrm_has_no_60_point_cap(client, monkeypatch):
    calls = []

    async def table(points):
        calls.append(len(points))
        n = len(points)
        return {"durations": [[0.0] * n for _ in range(n)], "distances": [[0.0] * n for _ in range(n)]}

    points = [{"latitude": 53.3 + i / 1000, "longitude": -6.3} for i in range(201)]
    ids = [str(i) for i in range(201)]
    routing_service.set_matrix_for_tests(table)
    try:
        monkeypatch.setattr(routing_service, "env", dataclasses.replace(routing_service.env, ROUTING_PROVIDER="osrm", OSRM_URL="http://osrm.test"))
        assert await routing_service.road_matrix(ids, points) is not None
        # Google's matrix keeps its cap (n² billed elements).
        monkeypatch.setattr(routing_service, "env", dataclasses.replace(routing_service.env, ROUTING_PROVIDER="google", OSRM_URL=""))
        assert await routing_service.road_matrix(ids, points) is None
        assert calls == [201]
    finally:
        routing_service.set_matrix_for_tests()


def fake_http(monkeypatch, handler):
    """Every httpx.AsyncClient the services open answers through `handler` instead of the network."""
    import httpx

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


async def test_our_osrm_and_vroom_get_the_routing_secret_header(monkeypatch):
    import httpx

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, str(request.url.copy_with(query=None)), request.headers.get("x-routing-key")))
        if request.url.path.startswith("/osrm/table"):
            return httpx.Response(200, json={"code": "Ok", "durations": [[0, 1], [1, 0]], "distances": [[0, 5], [5, 0]]})
        return httpx.Response(200, json={"code": 0})

    fake_http(monkeypatch, handler)
    points = [{"latitude": 53.3, "longitude": -6.3}, {"latitude": 53.31, "longitude": -6.29}]
    secret_env = dataclasses.replace(routing_service.env, OSRM_URL="https://routing.test/osrm", VROOM_URL="https://routing.test/vroom", ROUTING_SECRET="s3cret")
    monkeypatch.setattr(routing_service, "env", secret_env)
    monkeypatch.setattr(optimizer, "env", secret_env)

    assert (await routing_service._osrm_matrix(points))["durations"] == [[0, 1], [1, 0]]
    await optimizer._post_vroom({"vehicles": [], "jobs": []})

    assert seen[0][2] == "s3cret" and seen[0][1].startswith("https://routing.test/osrm/table/")
    # VROOM is posted to its root path, which the proxy serves as /vroom/.
    assert seen[1] == ("POST", "https://routing.test/vroom/", "s3cret")


async def test_no_routing_secret_means_no_header(monkeypatch):
    import httpx

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("x-routing-key"))
        return httpx.Response(200, json={"code": 0})

    fake_http(monkeypatch, handler)
    plain_env = dataclasses.replace(routing_service.env, VROOM_URL="http://127.0.0.1:3000", ROUTING_SECRET="")
    monkeypatch.setattr(routing_service, "env", plain_env)
    monkeypatch.setattr(optimizer, "env", plain_env)
    await optimizer._post_vroom({})
    assert seen == [None]
    assert routing_service.routing_headers() == {"User-Agent": "routify-api"}


async def test_route_line_comes_from_our_osrm_once_per_route_version(client):
    import uuid

    _, auth = await rider(client, "p6-geometry@example.com")
    built = await route_with_stops(client, auth, 4)
    calls = []

    async def road(points, steps):
        calls.append(len(points))
        return {"path": "_p~iF~ps|U_ulLnnqC", "legs": [{"distanceKm": 1.0, "durationMin": 4.0}] * (len(points) - 1),
                "distanceKm": float(len(points) - 1), "durationMin": 4.0 * (len(points) - 1)}

    routing_service.set_route_for_tests(road)
    try:
        first = await client.get(f"/api/v2/routes/{built['id']}/geometry", headers=auth)
        assert first.status_code == 200, first.text
        line = first.json()["data"]
        assert line["path"] == "_p~iF~ps|U_ulLnnqC" and [leg["stopId"] for leg in line["legs"]] == [s["delivery"]["id"] for s in built["stops"]]
        assert (await client.get(f"/api/v2/routes/{built['id']}/geometry", headers=auth)).json()["data"] == line
        assert calls == [4], "the same route version is served from the cache"
        assert (await client.get(f"/api/v2/routes/{built['id']}/geometry", headers={**auth, "If-None-Match": first.headers["etag"]})).status_code == 304

        # A stop delivered: a new route version, a new line (without that stop).
        stop = built["stops"][0]["delivery"]["id"]
        await client.post(f"/api/v2/stops/{stop}/events", headers={**auth, "Idempotency-Key": str(uuid.uuid4())}, json={"type": "deliver"})
        after = (await client.get(f"/api/v2/routes/{built['id']}/geometry", headers=auth)).json()["data"]
        assert calls == [4, 3] and stop not in [leg["stopId"] for leg in after["legs"]]
    finally:
        routing_service.set_route_for_tests()

    # No road router: no line (straight lines in the app), and nothing cached.
    async def none(points, steps):
        return None

    _, auth2 = await rider(client, "p6-geometry-none@example.com")
    routing_service.set_route_for_tests(none)
    try:
        other = await route_with_stops(client, auth2, 2, start=False)
        assert (await client.get(f"/api/v2/routes/{other['id']}/geometry", headers=auth2)).json()["data"]["path"] is None
        assert not await db.routegeometry.find_unique(where={"routeId": other["id"]})
    finally:
        routing_service.set_route_for_tests()


async def test_a_client_holding_the_straight_line_answer_gets_the_road_line_once_the_router_is_back(client):
    _, auth = await rider(client, "p6-geometry-late@example.com")
    built = await route_with_stops(client, auth, 3)
    url = f"/api/v2/routes/{built['id']}/geometry"

    async def none(points, steps):
        return None

    async def road(points, steps):
        return {"path": "_p~iF~ps|U_ulLnnqC", "legs": [{"distanceKm": 1.0, "durationMin": 4.0}] * (len(points) - 1),
                "distanceKm": float(len(points) - 1), "durationMin": 4.0 * (len(points) - 1)}

    routing_service.set_route_for_tests(none)
    try:
        straight = await client.get(url, headers=auth)
        assert straight.json()["data"]["path"] is None
        old = straight.headers["etag"]
        assert (await client.get(url, headers={**auth, "If-None-Match": old})).status_code == 304, "still no router: nothing new"
    finally:
        routing_service.set_route_for_tests()

    routing_service.set_route_for_tests(road)
    try:
        res = await client.get(url, headers={**auth, "If-None-Match": old})
        assert res.status_code == 200 and res.json()["data"]["path"] == "_p~iF~ps|U_ulLnnqC", "the cached straight line is replaced"
        assert res.headers["etag"] != old
        assert (await client.get(url, headers={**auth, "If-None-Match": res.headers["etag"]})).status_code == 304
    finally:
        routing_service.set_route_for_tests()


async def test_navigation_reroutes_through_the_backend(client):
    _, auth = await rider(client, "p6-navigation@example.com")

    async def road(points, steps):
        assert steps and len(points) == 2
        return {"path": "abc", "legs": [], "distanceKm": 1.2, "durationMin": 5.0,
                "steps": [{"distance": 300.0, "duration": 60.0, "name": "Grafton Street", "maneuver": {"type": "turn", "modifier": "left"}}]}

    routing_service.set_route_for_tests(road)
    try:
        res = await client.post("/api/v2/navigation/route", headers=auth, json={"start": {"latitude": 53.34, "longitude": -6.26},
                                                                                "target": {"latitude": 53.35, "longitude": -6.25}})
        assert res.status_code == 200
        assert res.json()["data"]["steps"][0]["maneuver"] == {"type": "turn", "modifier": "left"}
    finally:
        routing_service.set_route_for_tests()
    assert (await client.post("/api/v2/navigation/route", headers=auth, json={"start": {"latitude": 99, "longitude": 0}, "target": {"latitude": 1, "longitude": 1}})).status_code == 400


async def test_each_route_type_has_its_own_goal(monkeypatch):
    """Smartest: least time, one job per address. Most efficient: least distance, every stop. Nearest first: never VROOM."""
    seen = []

    async def fake_vroom(request: dict) -> dict:
        seen.append(request)
        steps = [{"type": "job", "id": j["id"], "distance": 1000 * (k + 1), "duration": 120 * (k + 1)} for k, j in enumerate(reversed(request["jobs"]))]
        return {"code": 0, "routes": [{"steps": steps}], "unassigned": []}

    monkeypatch.setattr(optimizer, "_vroom_url", lambda: "http://vroom.test")
    monkeypatch.setattr(optimizer, "_post_vroom", fake_vroom)
    origin = {"latitude": 53.30, "longitude": -6.30}
    # a and c are the same address, with b far away between them in the list.
    stops = [{"id": i, "latitude": lat, "longitude": -6.30, "addressKey": key} for i, lat, key in (("a", 53.31, "x"), ("b", 53.35, "y"), ("c", 53.31, "x"))]
    settings = {"route": {"avgSpeedKmh": 25, "stopServiceMinutes": 3}}

    smart = await optimizer.plan(origin, stops, "smart", settings)
    assert "costs" not in seen[0]["vehicles"][0] and [j["service"] for j in seen[0]["jobs"]] == [360, 180]
    assert smart["order"] == ["b", "a", "c"] and smart["distanceKm"] == 2.0 and smart["durationMin"] == 4 + 9
    assert [leg["id"] for leg in smart["legs"]] == smart["order"]

    shortest = await optimizer.plan(origin, stops, "shortest", settings)
    assert seen[1]["vehicles"][0]["costs"] == {"per_hour": 0, "per_km": 1000} and len(seen[1]["jobs"]) == 3
    assert shortest["order"] == ["c", "b", "a"]

    nearest = await optimizer.plan(origin, stops, "nearest_first", settings)
    assert len(seen) == 2 and nearest["order"] == ["a", "c", "b"]
