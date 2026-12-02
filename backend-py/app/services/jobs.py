"""Background jobs (P6b.2): stored in `jobs`, run by the worker process (python -m app.worker), never by the API.

The API enqueues. v2 answers with the job at once (the app polls GET /v2/jobs/{id}); v1 build/optimise wait for the
result (run_and_wait) so older apps keep their synchronous answer. Several workers can run: each job is claimed with
FOR UPDATE SKIP LOCKED, and a job whose worker died is queued again after STALE_AFTER.

P7.3: emails, report PDFs and the hourly maintenance run here too. A handler registered with `retries` is tried again
later (runAfter) when it fails; scheduled jobs use a unique dedupKey so that, with several workers, each runs once.

Serverless (Vercel, JOBS_INLINE): there is no worker. A job is run by the API invocation that queued it (right away for
run_and_wait, in the background for the rest, which the drain middleware keeps alive); GET /v2/jobs/{id} and the cron
route (routers/internal.py) pick up anything that was left behind. The queue, the claim and the retries are the same.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from contextvars import ContextVar
from datetime import timedelta
from typing import Any

from prisma.errors import UniqueViolationError

from .. import background
from ..config import env
from ..db import as_json, db
from ..errors import AppError, not_found
from ..http import now
from ..ids import new_id
from ..logger import log
from .google_usage import current_rider

# True while a job runs: planning then happens right here (this is the worker process), not in another job.
in_worker: ContextVar[bool] = ContextVar("in_worker", default=False)

STALE_AFTER = timedelta(minutes=10)
MAX_ATTEMPTS = 3
WAIT_POLL_SECONDS = 0.25
RETRY_AFTER = timedelta(minutes=1)  # times the attempt number

# Jobs this process is running now: a stopping worker puts the ones it could not finish back in the queue (P7.4).
running: set[str] = set()

Handler = Callable[[dict], Awaitable[Any]]
HANDLERS: dict[str, Handler] = {}
RETRIES: dict[str, int] = {}


def handler(job_type: str, *, retries: int = 0):
    def register(fn: Handler) -> Handler:
        HANDLERS[job_type] = fn
        RETRIES[job_type] = retries
        return fn
    return register


def serialize(job: Any) -> dict:
    return {"id": job.id, "type": job.type, "status": job.status, "result": job.result, "error": job.error,
            "createdAt": job.createdAt, "startedAt": job.startedAt, "finishedAt": job.finishedAt}


async def enqueue(job_type: str, payload: dict, *, rider_id: str | None = None, route_id: str | None = None, dedup_key: str | None = None,
                  kick: bool = True) -> Any:
    job = await db.job.create(data={"id": new_id(), "type": job_type, "input": as_json(payload), "riderId": rider_id, "routeId": route_id,
                                    "dedupKey": dedup_key})
    if kick and env.JOBS_INLINE:
        background.spawn(run_one(job.id), f"run job {job_type}")
    return job


async def schedule_once(job_type: str, dedup_key: str, payload: dict | None = None) -> bool:
    """Queues a scheduled job unless one with this key already exists (another worker queued it first)."""
    try:
        await enqueue(job_type, payload or {}, dedup_key=dedup_key, kick=False)  # the cron route / worker runs it
        return True
    except UniqueViolationError:
        return False


async def get_for(actor: dict, job_id: str) -> dict:
    job = await db.job.find_first(where={"id": job_id, "riderId": actor["id"]})
    if not job:
        raise not_found("Job")
    if env.JOBS_INLINE and job.status in ("queued", "running"):
        job = await _nudge(job)
    return serialize(job)


async def _nudge(job: Any) -> Any:
    """Serverless: the invocation that queued this job may have ended before running it (or died while running it), and
    there is no worker to notice. The app is polling anyway, so this is the moment to start it again."""
    if job.status == "running" and job.startedAt and job.startedAt < now() - STALE_AFTER:
        await requeue_stale()
        job = await db.job.find_unique(where={"id": job.id}) or job
    if job.status == "queued":
        background.spawn(run_one(job.id), f"run job {job.type}")  # claimed once, so a second kick does nothing
    return job


def _planning_failed() -> AppError:
    return AppError(503, "PLANNING_FAILED", "The route could not be planned right now. Please try again.")


def _planning_busy() -> AppError:
    return AppError(503, "PLANNING_BUSY", "Route planning is taking longer than usual. Please try again in a minute.")


async def run_and_wait(job_type: str, payload: dict, *, rider_id: str | None, timeout_s: float,
                       failed: Callable[[], AppError] = _planning_failed, busy: Callable[[], AppError] = _planning_busy) -> Any:
    """Enqueues and waits for the worker's answer (v1 build/optimise, report PDFs). 503 when no worker answered in time.

    An AppError raised by the job (e.g. a plan limit) reaches the caller as it was raised."""
    job = await enqueue(job_type, payload, rider_id=rider_id, kick=False)
    if env.JOBS_INLINE:
        # No worker: run it here, in this request. (If someone else claimed it first, the loop below waits for them.)
        await run_one(job.id)
        done, result = _settled(await db.job.find_unique(where={"id": job.id}), failed)
        if done:
            return result
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    while loop.time() < deadline:
        await asyncio.sleep(WAIT_POLL_SECONDS)
        done, result = _settled(await db.job.find_unique(where={"id": job.id}), failed)
        if done:
            return result
    log(logging.ERROR, "Job not finished in time (is the worker running?)", jobId=job.id, type=job_type)
    raise busy()


def _settled(row: Any, failed: Callable[[], AppError]) -> tuple[bool, Any]:
    """(True, result) when the job is done; raises what a failed job raised; (False, None) while it is still pending."""
    if row and row.status == "done":
        return True, row.result
    if row and row.status == "failed":
        raised = (row.result or {}).get("appError") if isinstance(row.result, dict) else None
        if raised:
            raise AppError(raised["status"], raised["code"], raised["message"], raised.get("details"))
        raise failed()
    return False, None


_CLAIM = """
UPDATE "jobs" SET "status" = 'running', "startedAt" = timezone('utc', now()), "attempts" = "attempts" + 1
WHERE "id" = (SELECT "id" FROM "jobs" WHERE "status" = 'queued' AND ("runAfter" IS NULL OR "runAfter" <= timezone('utc', now()))
              ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1)
RETURNING "id"
"""


_CLAIM_ONE = """
UPDATE "jobs" SET "status" = 'running', "startedAt" = timezone('utc', now()), "attempts" = "attempts" + 1
WHERE "id" = (SELECT "id" FROM "jobs" WHERE "id" = $1 AND "status" = 'queued' AND ("runAfter" IS NULL OR "runAfter" <= timezone('utc', now()))
              FOR UPDATE SKIP LOCKED)
RETURNING "id"
"""


async def run_one(job_id: str | None = None) -> bool:
    """Claims and runs the oldest queued job, or this one when `job_id` is given. False when there was nothing to claim."""
    rows = await db.query_raw(_CLAIM_ONE, job_id) if job_id else await db.query_raw(_CLAIM)
    if not rows:
        return False
    job = await db.job.find_unique(where={"id": rows[0]["id"]})
    running.add(job.id)
    token = in_worker.set(True)
    rider_token = current_rider.set(job.riderId)  # Google calls made for this job count for its rider
    try:
        fn = HANDLERS.get(job.type)
        if not fn:
            raise RuntimeError(f"No handler for job type {job.type}")
        result = await fn(job.input)
        await db.job.update(where={"id": job.id}, data={"status": "done", "result": as_json(result), "finishedAt": now()})
    except Exception as error:  # noqa: BLE001 - a failed job is recorded, never lost
        if isinstance(error, AppError):
            # The caller's answer (run_and_wait), e.g. 403 PLAN_LIMIT_REACHED: not a fault, never retried.
            raised = {"status": error.status, "code": error.code, "message": error.message, "details": error.details}
            log(logging.WARNING, "Job refused", jobId=job.id, type=job.type, code=error.code)
            await db.job.update(where={"id": job.id}, data={"status": "failed", "error": error.message, "result": as_json({"appError": raised}),
                                                            "finishedAt": now()})
        elif job.attempts <= RETRIES.get(job.type, 0):
            log(logging.WARNING, "Job failed; it will be tried again", jobId=job.id, type=job.type, attempt=job.attempts, exc_info=True)
            await db.job.update(where={"id": job.id}, data={"status": "queued", "startedAt": None, "runAfter": now() + RETRY_AFTER * job.attempts})
        else:
            log(logging.ERROR, "Job failed", jobId=job.id, type=job.type, exc_info=True)
            await db.job.update(where={"id": job.id}, data={"status": "failed", "error": "The job failed", "finishedAt": now()})
    finally:
        running.discard(job.id)
        in_worker.reset(token)
        current_rider.reset(rider_token)
    return True


async def release(job_ids: set[str]) -> int:
    """Puts jobs a stopping worker was in the middle of back in the queue at once (not after STALE_AFTER), without
    counting the interrupted run as an attempt. Another worker (or this one after its restart) picks them up."""
    if not job_ids:
        return 0
    return await db.execute_raw("""UPDATE "jobs" SET "status" = 'queued', "startedAt" = NULL, "attempts" = GREATEST(0, "attempts" - 1)
                                   WHERE "id" IN (SELECT jsonb_array_elements_text($1::jsonb)) AND "status" = 'running'""",
                                json.dumps(sorted(job_ids)))


async def requeue_stale() -> None:
    """Jobs left running by a worker that stopped: queued again (or failed after MAX_ATTEMPTS)."""
    cutoff = now() - STALE_AFTER
    await db.job.update_many(where={"status": "running", "startedAt": {"lt": cutoff}, "attempts": {"lt": MAX_ATTEMPTS}}, data={"status": "queued"})
    await db.job.update_many(where={"status": "running", "startedAt": {"lt": cutoff}, "attempts": {"gte": MAX_ATTEMPTS}},
                             data={"status": "failed", "error": "The job did not finish", "finishedAt": now()})


async def wait_idle(job_types: tuple[str, ...], timeout_s: float = 10.0) -> None:
    """Tests: waits until no job of these types is queued (and due) or running."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    while loop.time() < deadline:
        pending = await db.job.count(where={"type": {"in": list(job_types)}, "OR": [
            {"status": "running"}, {"status": "queued", "OR": [{"runAfter": None}, {"runAfter": {"lte": now()}}]}]})
        if not pending:
            return
        await asyncio.sleep(0.02)


async def delete_old() -> None:
    await db.job.delete_many(where={"finishedAt": {"lt": now() - timedelta(days=7)}})
