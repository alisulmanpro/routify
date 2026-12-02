"""Serverless start-up (Vercel). Runs before anything imports `prisma`, and does nothing anywhere else.

scripts/vercel_build.py copies the generated Prisma client to `_vendor/prisma` and the query engine next to `app/`
(both are inside the project, so they are certain to be part of the deployed function). Here we put them to use:
  - `_vendor` goes first on sys.path, so `import prisma` finds the generated client;
  - PRISMA_QUERY_ENGINE_BINARY points at the bundled engine. A zip does not always keep the executable bit, so when the
    file is not executable it is copied to the (writable) temp directory first.
"""
from __future__ import annotations

import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR_DIR = ROOT / "_vendor"
ENGINE_GLOB = "prisma-query-engine-*"


def prepare() -> None:
    if not os.environ.get("VERCEL"):
        return
    if (VENDOR_DIR / "prisma" / "client.py").exists() and str(VENDOR_DIR) not in sys.path:
        sys.path.insert(0, str(VENDOR_DIR))
    if os.environ.get("PRISMA_QUERY_ENGINE_BINARY"):
        return
    engine = next((p for p in sorted(ROOT.glob(ENGINE_GLOB)) if p.is_file()), None)
    if engine is None:
        return
    if not os.access(engine, os.X_OK):
        target = Path(tempfile.gettempdir()) / engine.name
        if not target.exists():
            shutil.copy2(engine, target)
            target.chmod(0o755)
        engine = target
    os.environ["PRISMA_QUERY_ENGINE_BINARY"] = str(engine)
