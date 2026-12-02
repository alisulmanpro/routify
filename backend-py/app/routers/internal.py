"""Routes for the platform itself, not for the apps: the Vercel cron (see vercel.json)."""
from __future__ import annotations

import asyncio
import hmac
import logging

from fastapi import APIRouter, Request

from ..config import env
from ..errors import unauthorized
from ..http import respond
from ..logger import log

# Registers the job handlers (the worker process imports the same modules): a job can run inside the API on Vercel.
from ..services import alerts as _alerts  # noqa: F401 - alerts, alert_notice
from ..services import auth_service as _auth_service  # noqa: F401 - password_reset_code
from ..services import jobs, maintenance
from ..services import mailer as _mailer  # noqa: F401 - send_email
from ..services import optimizer as _optimizer  # noqa: F401 - plan
from ..services import report_service as _report_service  # noqa: F401 - report_pdf
from ..services import route_service as _route_service  # noqa: F401 - optimize_route

router = APIRouter(prefix="/internal")

CRON_BUDGET_SECONDS = 200  # leaves room inside the function's time limit for the job that is running when the budget ends


@router.get("/cron")
async def cron(request: Request):
    """What the worker does on a timer, once per call: puts stuck jobs back in the queue, queues the scheduled ones
    (hourly maintenance, alerts) and runs whatever is waiting. Vercel calls it with `Authorization: Bearer $CRON_SECRET`."""
    expected = f"Bearer {env.CRON_SECRET}" if env.CRON_SECRET else ""
    given = request.headers.get("authorization", "")
    if not expected or not hmac.compare_digest(given.encode(), expected.encode()):
        raise unauthorized("Invalid cron credentials")
    loop = asyncio.get_running_loop()
    started = loop.time()
    await jobs.requeue_stale()
    await maintenance.schedule()
    ran = 0
    while loop.time() - started < CRON_BUDGET_SECONDS and await jobs.run_one():
        ran += 1
    log(logging.INFO, "Cron finished", jobsRun=ran, seconds=round(loop.time() - started, 1))
    return respond({"jobsRun": ran})
