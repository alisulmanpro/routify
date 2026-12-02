# Backend on Vercel

Root Directory in the Vercel project: `backend-py`. Framework preset: FastAPI (or Other). Leave **Build Command empty**
(`pyproject.toml` defines it: `scripts/vercel_build.py`) and do not set an Output Directory.

## What a deploy does
1. Installs `pyproject.toml` dependencies (same list as `requirements.txt`, Python 3.13 from `.python-version`).
2. `scripts/vercel_build.py`: `prisma generate` → copies the client to `_vendor/` → bundles the query engine →
   **`prisma migrate deploy`** (creates/updates the database tables from `prisma/migrations`) → optional admin seed.
3. Serves `app.main:app`. `/health` and `/ready` check it.

Migrations run on **production** builds only (`VERCEL_ENV=production`); set `RUN_MIGRATIONS=true` to run them on a preview build too.
They use `DIRECT_URL` (Neon, no `-pooler`); when it is missing it is derived from `DATABASE_URL`.

## Environment variables (Production)
| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon **pooled** URL (`-pooler` host, `pgbouncer=true`) |
| `DIRECT_URL` | Neon **direct** URL (no `-pooler`) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `FILE_SIGNING_SECRET` | 64 hex characters each |
| `CORS_ORIGINS` | the admin-web origin(s), comma separated, **never `*`** |
| `TRUST_PROXY` | `1` |
| `COOKIE_SAMESITE` | `none` if admin-web is on another site than the API (needs `COOKIE_SECURE=true`) |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Cloudflare R2 / S3 (Vercel has no disk) |
| `CRON_SECRET` | any random string of 16+ characters |
| `EMAIL_PROVIDER` + its keys, `PAYMENT_STORES` (`revenuecat`/`apple`/`google`, never `mock`), `GEOCODING_*` | as on Render (`render.yaml` lists them) |
| `SEED_ADMIN=true`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | **first deploy only**, then delete `SEED_ADMIN` and `ADMIN_PASSWORD` |

## How background work runs without a worker
- `JOBS_INLINE` is on by default on Vercel. Route planning, report PDFs and emails still go through the `jobs` table, but the
  API invocation that queued a job runs it, and stays alive (`JOB_DRAIN_SECONDS`) until it is done.
- `GET /api/v2/jobs/{id}` starts a job that was left behind (the app polls this anyway).
- `GET /internal/cron` (Vercel cron, `vercel.json`) requeues stuck jobs, queues the hourly maintenance and runs what waits.
  It is daily by default so it works on every plan; on Pro use `*/5 * * * *` (then the 5-minute alerts run too).

## If the build stops at the migration
- `P3005` — the database has tables but no migration history. Use an empty database (new Neon branch), or baseline once:
  `prisma migrate resolve --applied <folder>` for each folder in `prisma/migrations`.
- `P1001` — the database is not reachable: check `DIRECT_URL` (the build retries 3 times for a sleeping Neon database).
