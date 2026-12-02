"""Fire-and-forget work that must not hold up (or leak through) the response, like sending email."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable

from .logger import log

_tasks: set[asyncio.Task] = set()


def spawn(work: Awaitable[None], what: str) -> None:
    async def run() -> None:
        try:
            await work
        except Exception:  # noqa: BLE001 - a background failure is logged, never raised into a request
            log(logging.ERROR, f"Background task failed: {what}", exc_info=True)

    task = asyncio.create_task(run())
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def wait_all() -> None:
    """Tests use this to let queued work finish before asserting on it (including the emails the worker sends)."""
    from .services import jobs

    while _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)
    await jobs.wait_idle(("send_email", "password_reset_code", "signup_code"))


async def drain(timeout_s: float) -> None:
    """Serverless: waits (up to `timeout_s`) for work started by requests, so the invocation is not frozen in the middle of
    a job or an email. Work that is still running afterwards is left to the job queue (GET /v2/jobs/{id} and the cron route
    run it again once it is stale)."""
    if not _tasks:
        return
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    while _tasks:
        remaining = deadline - loop.time()
        if remaining <= 0:
            log(logging.WARNING, "Background work still running at the end of the invocation", tasks=len(_tasks))
            return
        await asyncio.wait(list(_tasks), timeout=remaining)
