"""Vercel build step (pyproject.toml: [tool.vercel.scripts] build). Runs after the dependencies are installed.

  1. prisma generate           the Prisma client for prisma/schema.prisma
  2. copy the client           to _vendor/prisma, inside the project, so it is certain to be in the deployed function
  3. bundle the query engine   next to app/ (scripts/bundle_prisma_engine.py), which Prisma needs at run time
  4. prisma migrate deploy     creates / updates the database tables from prisma/migrations (production builds only)
  5. seed the admin            only when SEED_ADMIN=true (first deploy), never fatal

Environment (Vercel project settings):
  DATABASE_URL  Neon pooled URL (host contains "-pooler", with pgbouncer=true): what the API uses.
  DIRECT_URL    Neon direct URL (no "-pooler"): used only here, for the migrations. Derived from DATABASE_URL when missing.
  RUN_MIGRATIONS=true|false   default: migrate on production builds only, so a preview build never changes the live tables.
  SEED_ADMIN=true             with ADMIN_EMAIL + ADMIN_PASSWORD: creates the platform admin (resets its password if it exists).

Run it yourself from backend-py:  python -m scripts.vercel_build
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / "_vendor"
RETRYABLE = ("P1001", "P1002", "P1017", "Can't reach database server", "timed out")
_URL = re.compile(r"postgres(?:ql)?://\S+")


def redact(text: str) -> str:
    return _URL.sub("postgresql://***", text)


def direct_url_from(database_url: str) -> str:
    """The Neon pooled URL without the pooler: host "-pooler" removed, pgbouncer=true dropped."""
    parts = urlsplit(database_url)
    host = parts.netloc.replace("-pooler", "", 1)
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k.lower() != "pgbouncer"])
    return urlunsplit((parts.scheme, host, parts.path, query, parts.fragment))


def should_migrate(environ: dict[str, str]) -> bool:
    flag = environ.get("RUN_MIGRATIONS", "").strip().lower()
    if flag in ("true", "1", "yes"):
        return True
    if flag in ("false", "0", "no"):
        return False
    return environ.get("VERCEL_ENV") == "production"


def run(args: list[str], *, env: dict[str, str]) -> tuple[int, str]:
    result = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, text=True, check=False)
    output = redact((result.stdout or "") + (result.stderr or ""))
    print(output, end="" if output.endswith("\n") else "\n")
    return result.returncode, output


def step(title: str) -> None:
    print(f"\n==> {title}", flush=True)


def generate_client(env: dict[str, str]) -> None:
    step("prisma generate")
    code, _ = run([sys.executable, "-m", "prisma", "generate"], env=env)
    if code:
        sys.exit("prisma generate failed")


def vendor_client(env: dict[str, str]) -> None:
    step("copy the generated client to _vendor/prisma")
    code, out = run([sys.executable, "-c", "import pathlib, prisma; print(pathlib.Path(prisma.__file__).parent)"], env=env)
    package = Path(out.strip().splitlines()[-1]) if code == 0 and out.strip() else None
    if package is None or not (package / "client.py").exists():
        sys.exit("The generated Prisma client was not found (prisma/client.py)")
    target = VENDOR / "prisma"
    shutil.rmtree(target, ignore_errors=True)
    shutil.copytree(package, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    print(f"copied {package} -> {target}")


def bundle_engine(env: dict[str, str]) -> None:
    step("bundle the Prisma query engine")
    code, _ = run([sys.executable, "-m", "scripts.bundle_prisma_engine"], env=env)
    if code:
        sys.exit("Could not bundle the Prisma query engine")


def migrate(env: dict[str, str]) -> None:
    step("prisma migrate deploy (database tables)")
    if not env.get("DATABASE_URL"):
        sys.exit("DATABASE_URL is not set: add it in Vercel > Settings > Environment Variables (Production)")
    if not env.get("DIRECT_URL"):
        env["DIRECT_URL"] = direct_url_from(env["DATABASE_URL"])
        print("DIRECT_URL is not set; using DATABASE_URL without '-pooler' and pgbouncer. Set DIRECT_URL to be explicit.")
    for attempt in range(1, 4):  # a sleeping Neon database needs a moment to wake up
        code, out = run([sys.executable, "-m", "prisma", "migrate", "deploy"], env=env)
        if code == 0:
            return
        if "P3005" in out:
            sys.exit(
                "\nP3005: the database already has tables but no migration history, so Prisma will not touch it.\n"
                "Either use an empty database (Neon: create a new branch/database), or mark the existing migrations as applied once:\n"
                "  prisma migrate resolve --applied <migration folder name>   (for each folder in prisma/migrations)\n")
        if attempt < 3 and any(marker in out for marker in RETRYABLE):
            print(f"Database not reachable yet (attempt {attempt}/3); trying again in 8 seconds")
            time.sleep(8)
            continue
        sys.exit("prisma migrate deploy failed (see the log above)")


def seed_admin(env: dict[str, str]) -> None:
    step("seed the platform admin")
    if not (env.get("ADMIN_EMAIL") and env.get("ADMIN_PASSWORD")):
        print("SEED_ADMIN=true but ADMIN_EMAIL / ADMIN_PASSWORD are not set; skipped")
        return
    code, _ = run([sys.executable, "-m", "scripts.seed_admin"], env=env)
    print("admin ready" if code == 0 else "WARNING: the admin could not be created (the API itself is fine); run scripts.seed_admin later")


def main() -> int:
    env = dict(os.environ)
    # `prisma generate` does not connect, but it wants the variables to exist.
    env.setdefault("DATABASE_URL", "postgresql://user:password@localhost:5432/db")
    env.setdefault("DIRECT_URL", env["DATABASE_URL"])
    generate_client(env)
    vendor_client(env)
    bundle_engine(env)
    if should_migrate(os.environ):
        migrate(dict(os.environ))  # the real variables only: the placeholder URL above must never be migrated
    else:
        step("prisma migrate deploy skipped (not a production build; set RUN_MIGRATIONS=true to run it)")
    if os.environ.get("SEED_ADMIN", "").strip().lower() in ("true", "1", "yes") and should_migrate(os.environ):
        seed_admin(dict(os.environ))
    print("\nVercel build step finished")
    return 0


if __name__ == "__main__":
    sys.exit(main())
