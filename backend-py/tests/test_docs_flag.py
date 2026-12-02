"""/docs and /openapi.json: on in development, off in production unless ENABLE_DOCS=true."""
from __future__ import annotations

import dataclasses
from unittest import mock

import httpx
import pytest

from app import main
from app.config import env


async def _status(path: str, **changes) -> int:
    with mock.patch.object(main, "env", dataclasses.replace(env, **changes)):
        application = main.create_app(run_jobs=False)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application), base_url="http://test") as client:
        return (await client.get(path)).status_code


@pytest.mark.parametrize("path", ["/docs", "/openapi.json"])
async def test_docs_are_off_in_production_by_default(path):
    assert await _status(path, NODE_ENV="production", ENABLE_DOCS=False) == 404


@pytest.mark.parametrize("path", ["/docs", "/openapi.json"])
async def test_enable_docs_turns_them_on_in_production(path):
    assert await _status(path, NODE_ENV="production", ENABLE_DOCS=True) == 200


async def test_docs_stay_on_in_development():
    assert await _status("/docs", NODE_ENV="development", ENABLE_DOCS=False) == 200
