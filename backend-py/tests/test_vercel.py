"""Vercel deployment: start-up helper, build-script helpers, job results and the cron route."""
from __future__ import annotations

import os
import stat
import sys
import tomllib
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

from app import _runtime
from app.errors import AppError
from app.services import jobs
from scripts import vercel_build


def _fake_project(tmp_path):
    (tmp_path / "_vendor" / "prisma").mkdir(parents=True)
    (tmp_path / "_vendor" / "prisma" / "client.py").write_text("")
    engine = tmp_path / "prisma-query-engine-rhel-openssl-3.0.x"
    engine.write_bytes(b"\x7fELF")
    engine.chmod(0o644)  # a zip that lost the executable bit
    return engine


def test_runtime_prepare_does_nothing_outside_vercel(tmp_path):
    _fake_project(tmp_path)
    with mock.patch.dict(os.environ, {}, clear=False), mock.patch.object(_runtime, "ROOT", tmp_path), \
            mock.patch.object(_runtime, "VENDOR_DIR", tmp_path / "_vendor"), mock.patch.object(sys, "path", list(sys.path)):
        os.environ.pop("VERCEL", None)
        os.environ.pop("PRISMA_QUERY_ENGINE_BINARY", None)
        _runtime.prepare()
        assert "PRISMA_QUERY_ENGINE_BINARY" not in os.environ
        assert str(tmp_path / "_vendor") not in sys.path


def test_runtime_prepare_uses_the_bundled_client_and_engine_on_vercel(tmp_path):
    engine = _fake_project(tmp_path)
    scratch = tmp_path / "tmp"
    scratch.mkdir()
    with mock.patch.dict(os.environ, {"VERCEL": "1"}), mock.patch.object(_runtime, "ROOT", tmp_path), \
            mock.patch.object(_runtime, "VENDOR_DIR", tmp_path / "_vendor"), mock.patch.object(sys, "path", list(sys.path)), \
            mock.patch.object(_runtime.tempfile, "gettempdir", return_value=str(scratch)):
        os.environ.pop("PRISMA_QUERY_ENGINE_BINARY", None)
        _runtime.prepare()
        assert sys.path[0] == str(tmp_path / "_vendor")
        used = os.environ["PRISMA_QUERY_ENGINE_BINARY"]
        assert used == str(scratch / engine.name)  # copied, because the original was not executable
        assert os.stat(used).st_mode & stat.S_IXUSR
        assert (scratch / engine.name).read_bytes() == b"\x7fELF"


def test_runtime_prepare_keeps_an_engine_the_environment_already_names(tmp_path):
    _fake_project(tmp_path)
    with mock.patch.dict(os.environ, {"VERCEL": "1", "PRISMA_QUERY_ENGINE_BINARY": "/somewhere/engine"}), \
            mock.patch.object(_runtime, "ROOT", tmp_path), mock.patch.object(_runtime, "VENDOR_DIR", tmp_path / "_vendor"), \
            mock.patch.object(sys, "path", list(sys.path)):
        _runtime.prepare()
        assert os.environ["PRISMA_QUERY_ENGINE_BINARY"] == "/somewhere/engine"


def test_direct_url_drops_the_neon_pooler():
    pooled = "postgresql://u:p@ep-cool-1234-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&pgbouncer=true&connect_timeout=15"
    assert vercel_build.direct_url_from(pooled) == "postgresql://u:p@ep-cool-1234.eu-central-1.aws.neon.tech/neondb?sslmode=require&connect_timeout=15"


@pytest.mark.parametrize("environ, expected", [
    ({"VERCEL_ENV": "production"}, True),
    ({"VERCEL_ENV": "preview"}, False),
    ({"VERCEL_ENV": "preview", "RUN_MIGRATIONS": "true"}, True),
    ({"VERCEL_ENV": "production", "RUN_MIGRATIONS": "false"}, False),
    ({}, False),
])
def test_migrations_run_on_production_builds_unless_told_otherwise(environ, expected):
    assert vercel_build.should_migrate(environ) is expected


def test_build_logs_never_show_database_urls():
    assert "secret" not in vercel_build.redact("Error: P1001 at postgresql://user:secret@ep-x.neon.tech/db?sslmode=require")


def test_settled_job_results():
    failed = lambda: AppError(503, "PLANNING_FAILED", "failed")
    assert jobs._settled(SimpleNamespace(status="done", result={"ok": 1}), failed) == (True, {"ok": 1})
    assert jobs._settled(SimpleNamespace(status="queued", result=None), failed) == (False, None)
    assert jobs._settled(None, failed) == (False, None)
    with pytest.raises(AppError) as plain:
        jobs._settled(SimpleNamespace(status="failed", result=None), failed)
    assert plain.value.code == "PLANNING_FAILED"
    refused = {"appError": {"status": 403, "code": "PLAN_LIMIT_REACHED", "message": "limit", "details": None}}
    with pytest.raises(AppError) as limit:
        jobs._settled(SimpleNamespace(status="failed", result=refused), failed)
    assert (limit.value.status, limit.value.code) == (403, "PLAN_LIMIT_REACHED")


async def test_cron_route_needs_the_secret(client):
    from app.routers import internal

    secret = "cron-secret-for-tests-0123456789"
    with mock.patch.object(internal, "env", SimpleNamespace(CRON_SECRET=secret)):
        assert (await client.get("/internal/cron")).status_code == 401
        assert (await client.get("/internal/cron", headers={"Authorization": "Bearer wrong"})).status_code == 401
        ok = await client.get("/internal/cron", headers={"Authorization": f"Bearer {secret}"})
    assert ok.status_code == 200 and "jobsRun" in ok.json()["data"]


async def test_cron_route_is_closed_when_no_secret_is_configured(client):
    from app.routers import internal

    with mock.patch.object(internal, "env", SimpleNamespace(CRON_SECRET="")):
        assert (await client.get("/internal/cron", headers={"Authorization": "Bearer "})).status_code == 401


def test_pyproject_dependencies_match_requirements_txt():
    root = Path(__file__).resolve().parent.parent
    pinned = {line.strip() for line in (root / "requirements.txt").read_text().splitlines() if line.strip() and not line.lstrip().startswith("#")}
    declared = set(tomllib.loads((root / "pyproject.toml").read_text())["project"]["dependencies"])
    assert declared == pinned, "keep pyproject.toml [project].dependencies equal to requirements.txt (Vercel installs from pyproject)"


def test_vercel_entrypoint_and_cron_are_configured():
    import json

    root = Path(__file__).resolve().parent.parent
    vercel = tomllib.loads((root / "pyproject.toml").read_text())["tool"]["vercel"]
    assert vercel["entrypoint"] == "app.main:app" and vercel["scripts"]["build"] == "python scripts/vercel_build.py"
    assert (root / "scripts" / "vercel_build.py").exists()
    assert json.loads((root / "vercel.json").read_text())["crons"][0]["path"] == "/internal/cron"
