"""Push notifications to riders' phones (iOS and Android) through Expo's push service, which talks to Apple and Google.

The app registers its Expo push token (POST /v2/push-token). The server decides when to push: `notify()` queues a "push"
job (so a slow or failed send never slows a request, and is retried), the worker sends it. A dedup key makes a push that
is triggered from several places or workers go out once. Dead tokens (the app was uninstalled) are removed when Expo says so.
"""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from prisma.errors import UniqueViolationError

from ..config import env
from ..db import db
from ..http import now
from ..ids import new_id
from ..logger import log
from . import jobs

EXPO_URL = "https://exp.host/--/api/v2/push/send"
# The riders are in Ireland: the morning reminder goes out at 08:00 their time.
LOCAL_TZ = ZoneInfo("Europe/Dublin")
MORNING_HOUR = 8


def valid_token(token: str) -> bool:
    return token.startswith(("ExponentPushToken[", "ExpoPushToken[")) and token.endswith("]") and 20 <= len(token) <= 200


async def register(user_id: str, token: str, platform: str) -> dict:
    """Saves this phone's token for the rider. The same phone used by another rider before moves to this one."""
    try:
        await db.pushtoken.upsert(where={"token": token}, data={
            "create": {"id": new_id(), "userId": user_id, "token": token, "platform": platform},
            "update": {"userId": user_id, "platform": platform},
        })
    except UniqueViolationError:  # two requests registering the same new token at once: the other one saved it
        await db.pushtoken.update_many(where={"token": token}, data={"userId": user_id, "platform": platform})
    return {"registered": True}


async def unregister(user_id: str, token: str | None) -> dict:
    where: dict[str, Any] = {"userId": user_id}
    if token:
        where["token"] = token
    await db.pushtoken.delete_many(where=where)
    return {"registered": False}


async def notify(user_id: str, title: str, body: str, *, data: dict | None = None, dedup_key: str | None = None) -> bool:
    """Queues a push for all of the rider's phones. False when it is off, the rider has no phone registered, or this
    dedup key was already queued."""
    if not env.PUSH_ENABLED or not await db.pushtoken.count(where={"userId": user_id}):
        return False
    payload = {"userId": user_id, "title": title, "body": body, "data": data or {}}
    try:
        await jobs.enqueue("push", payload, rider_id=user_id, dedup_key=dedup_key)
    except UniqueViolationError:
        return False
    return True


@jobs.handler("push", retries=2)
async def _push_job(payload: dict) -> dict:
    tokens = await db.pushtoken.find_many(where={"userId": payload["userId"]})
    if not tokens:
        return {"sent": 0}
    messages = [{"to": t.token, "title": payload["title"], "body": payload["body"], "data": payload.get("data") or {},
                 "sound": "default", "priority": "high", "channelId": "default"} for t in tokens]
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if env.EXPO_PUSH_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {env.EXPO_PUSH_ACCESS_TOKEN}"
    async with httpx.AsyncClient(timeout=15) as client:
        res = await client.post(EXPO_URL, json=messages, headers=headers)
    if res.status_code >= 500 or res.status_code == 429:
        raise RuntimeError(f"Expo push answered {res.status_code}")  # retried
    if res.status_code >= 400:
        log(logging.ERROR, "Expo push refused", status=res.status_code)
        return {"sent": 0}
    tickets = res.json().get("data") or []
    dead = [t.token for t, ticket in zip(tokens, tickets, strict=False)
            if ticket.get("status") == "error" and (ticket.get("details") or {}).get("error") == "DeviceNotRegistered"]
    if dead:
        await db.pushtoken.delete_many(where={"token": {"in": dead}})
    return {"sent": len(tokens) - len(dead), "removed": len(dead)}


# ---------- When the server pushes ----------

async def plan_active(payment: Any) -> None:
    await notify(payment.userId, "Your plan is active", "Thank you. You can add deliveries and plan routes again.",
                 data={"screen": "SubscriptionScreen"}, dedup_key=f"push:paid:{payment.id}")


async def subscriptions_expired(user_ids: list[str]) -> None:
    day = now().strftime("%Y-%m-%d")
    for user_id in user_ids:
        await notify(user_id, "Your plan has ended", "Choose a plan to keep adding deliveries and planning routes.",
                     data={"screen": "Paywall"}, dedup_key=f"push:expired:{user_id}:{day}")


async def remind_subscriptions_ending() -> int:
    """Riders whose plan or trial ends within 3 days (once per rider per period end)."""
    soon = now() + timedelta(days=3)
    subs = await db.subscription.find_many(where={"status": {"in": ["trialing", "active"]}, "currentPeriodEnd": {"gt": now(), "lte": soon},
                                                  "cancelAtPeriodEnd": False})
    sent = 0
    for sub in subs:
        left = max(1, (sub.currentPeriodEnd - now()).days + 1)
        trial = str(sub.status) == "trialing" or str(sub.planKey) == "trial"
        title = "Your free trial ends soon" if trial else "Your plan renews soon"
        body = f"{left} day{'s' if left != 1 else ''} left. Open Routify to manage your plan."
        if await notify(sub.userId, title, body, data={"screen": "SubscriptionScreen"}, dedup_key=f"push:ending:{sub.id}:{sub.currentPeriodEnd:%Y-%m-%d}"):
            sent += 1
    return sent


async def remind_planned_routes(day: str) -> int:
    """A rider with a planned, unstarted route for today gets a morning nudge."""
    routes = await db.route.find_many(where={"serviceDate": day, "status": "planned"})
    sent = 0
    for route in routes:
        count = await db.delivery.count(where={"routeId": route.id, "status": "pending"})
        if count and await notify(route.riderId, "Your route is ready", f"{route.name or 'Today'}: {count} stop{'s' if count != 1 else ''} waiting. Tap to start.",
                                  data={"screen": "RouteMapScreen", "routeId": route.id}, dedup_key=f"push:morning:{route.id}:{day}"):
            sent += 1
    return sent


@jobs.handler("push_daily")
async def _daily_job(payload: dict) -> dict:
    return {"ending": await remind_subscriptions_ending(), "routes": await remind_planned_routes(payload["day"])}


async def schedule() -> None:
    """Called with the maintenance schedule (about once a minute per worker): at 08:00 Dublin time, one daily run."""
    if not env.PUSH_ENABLED:
        return
    local = now().astimezone(LOCAL_TZ)
    if local.hour == MORNING_HOUR:
        day = local.strftime("%Y-%m-%d")
        await jobs.schedule_once("push_daily", f"push_daily:{day}", {"day": day})
