# Deploying Routify on Oracle Cloud

This is the production deployment guide for the Routify API (`backend-py/`). The API runs on an
Oracle Cloud instance; the database is PostgreSQL on Neon; the admin console is the static
`admin-web/` build on Vercel. Nothing here creates a `.env` for you: fill in the values yourself
and never commit them.

## Architecture

| Piece | Where | How it runs |
|:--|:--|:--|
| API | Oracle Cloud instance | `python -m app` on uvicorn, one systemd service |
| Worker | Same instance | `python -m app.worker`, a second systemd service |
| Database | Neon | Pooled `DATABASE_URL` for the API, direct `DIRECT_URL` for migrations |
| Admin console | Vercel | Static `admin-web` build (see `admin-web/vercel.json`) |
| Files | S3-compatible bucket | `STORAGE_BACKEND=s3` (`S3_*`); local disk is for development only |
| Errors / alerts | Sentry + Slack-compatible webhook | `SENTRY_DSN`, `ALERT_WEBHOOK_URL` |

Run the API and the worker as **separate** systemd services. The worker handles route
optimisation, report PDFs, emails and the hourly maintenance job; the API only enqueues work.
Both read the same environment file and connect to the same Neon database.

## Required environment variables

Copy `backend-py/.env.example` as your reference. Store the real values in a root-owned file such
as `/etc/routify/api.env` (mode `600`) and point both systemd units at it. At minimum:

| Variable | Notes |
|:--|:--|
| `NODE_ENV` | `production` |
| `PORT` | `4000` (or whatever the reverse proxy forwards to) |
| `DATABASE_URL` | Neon **pooled** URL (`-pooler` host, `pgbouncer=true`, `connect_timeout=15`) |
| `DIRECT_URL` | Neon **direct** URL, no `-pooler`; used only by `prisma migrate deploy` |
| `JWT_ACCESS_SECRET` | 64 hex characters (`python -c "import secrets; print(secrets.token_hex(32))"`) |
| `JWT_REFRESH_SECRET` | 64 hex characters, different from the access secret |
| `FILE_SIGNING_SECRET` | 64 hex characters, used for signed file URLs |
| `CORS_ORIGINS` | Comma-separated admin-web origin(s), e.g. `https://routify-web.vercel.app` |
| `TRUST_PROXY` | `1` behind the HTTPS reverse proxy (see below) |
| `STORAGE_DIR` | Not used when `STORAGE_BACKEND=s3`; otherwise a path on a persistent disk |
| `STORAGE_BACKEND` | `s3` in production, with `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| `GEOCODING_PROVIDER` | `google` (with `GOOGLE_MAPS_API_KEY`), `nominatim` (with `GEOCODING_USER_AGENT`) or `none` |
| `ROUTING_PROVIDER` | `osrm` with `OSRM_URL`, or `google`, or `none`; optional `VROOM_URL` |
| `EMAIL_PROVIDER` | A real provider (`smtp`, `brevo`, `resend`, …) with its keys; `console` is refused in production |
| `PAYMENT_STORES` | `revenuecat` (plus `apple`/`google` if used). `mock` must not be in production |
| `MIN_APP_VERSION` / `LATEST_APP_VERSION` | Raise after each store release |
| `SENTRY_DSN` | Optional but recommended; empty turns Sentry off |
| `ALERT_WEBHOOK_URL` | Optional Slack-compatible incoming webhook; empty turns alerts off |

Optional, but needed for a multi-process or multi-instance API: `REDIS_URL` and
`REDIS_KEY_PREFIX` (shared rate limits and caches), `WEB_CONCURRENCY`, `WORKER_CONCURRENCY` and
`GRACEFUL_SHUTDOWN_SECONDS`. See `backend-py/.env.example` for the full list and the
corresponding validation in `backend-py/app/config.py`.

### Cookie settings (documented, not changed)

The defaults stay as they are: `COOKIE_SAMESITE=strict` and `COOKIE_SECURE` defaults to `true` in
production. **A SameSite=strict cookie is not sent on cross-site requests**, so the admin console
and the API must share one parent domain. Put the console on `admin.example.com` and the API on
`api.example.com` (or serve both from one host) rather than mixing `*.vercel.app` with an
unrelated API domain. If you must use different sites, the only supported option is
`COOKIE_SAMESITE=none` with `COOKIE_SECURE=true` — but that weakens the default protection and is
not recommended. Do not change these defaults unless you understand the trade-off.

## systemd units

Create a dedicated user and directory first:

```text
sudo useradd --system --create-home --shell /usr/sbin/nologin routify
sudo mkdir -p /opt/routify /etc/routify
sudo chown -R routify:routify /opt/routify
# put the repo at /opt/routify/backend-py and the venv at /opt/routify/backend-py/.venv
```

`/etc/systemd/system/routify-api.service`:

```text
[Unit]
Description=Routify API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=routify
Group=routify
WorkingDirectory=/opt/routify/backend-py
EnvironmentFile=/etc/routify/api.env
ExecStart=/opt/routify/backend-py/.venv/bin/python -m app --host 127.0.0.1 --port 4000 --no-reload
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=60
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/routify-worker.service`:

```text
[Unit]
Description=Routify worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=routify
Group=routify
WorkingDirectory=/opt/routify/backend-py
EnvironmentFile=/etc/routify/api.env
ExecStart=/opt/routify/backend-py/.venv/bin/python -m app.worker
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=60
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Enable both so they start on boot and restart after a crash:

```text
sudo systemctl daemon-reload
sudo systemctl enable --now routify-api routify-worker
sudo systemctl status routify-api routify-worker
```

Check the logs with `journalctl -u routify-api -f` and `journalctl -u routify-worker -f`. Both
services use the same `NODE_ENV=production` file; do not run the worker with a different database.

## Reverse proxy, HTTPS and TRUST_PROXY

Terminate TLS at a reverse proxy on the same instance and forward only to `127.0.0.1:4000`. Caddy
gets certificates automatically:

```text
api.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4000
}
```

An nginx equivalent must set the forwarding headers the API reads:

```text
server {
    listen 443 ssl http2;
    server_name api.example.com;
    # ssl_certificate ... ; ssl_certificate_key ... ;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_read_timeout 120s;
    }
}
```

Set `TRUST_PROXY=1` so rate limits use the caller's IP from `X-Forwarded-For` rather than the
proxy's. Use `0` when the API is reached directly (for example on localhost); each additional
trusted proxy hop increases the number.

## Database backup and migrations

Migrations are additive and are applied with the **direct** connection. Never run
`prisma migrate reset` or `pytest` against production: the test suite wipes its database.

1. **Back up first.** The simplest Neon backup is a branch: in the Neon console create a branch
   from the current production branch (or run `pg_dump` against `DIRECT_URL` and store the dump
   somewhere safe). Confirm the backup exists before continuing.
2. Apply the migrations from the deployed code:

   ```text
   cd /opt/routify/backend-py
   set -a; . /etc/routify/api.env; set +a
   .venv/bin/prisma migrate deploy
   ```

   `prisma migrate deploy` reads `DIRECT_URL` from the environment. Make sure it is the production
   direct URL, not the pooled one.
3. Restart the services after a schema change: `sudo systemctl restart routify-api routify-worker`.
4. For local schema work use `prisma migrate dev --name <what-changed>` and commit the generated
   migration; production only ever runs `migrate deploy`.

## CORS

`CORS_ORIGINS` must contain every browser origin that calls the API. In production that includes
the Vercel admin console, for example:

```text
CORS_ORIGINS=https://routify-web.vercel.app
```

Add a custom admin domain here too if you use one. Do not use `*`: the browser sends the refresh
cookie with `credentials: 'include'`, which requires an exact origin.

## Sentry and alerts

**Sentry.** Set `SENTRY_DSN` on both services (the same DSN is fine; events are tagged
`component=api` and `component=worker`). `SENTRY_TRACES_SAMPLE_RATE` controls performance sampling
(default `0.05`; `0` keeps errors only). Empty `SENTRY_DSN` disables reporting.

**Alerts.** Set `ALERT_WEBHOOK_URL` to a Slack-compatible incoming webhook. The worker checks
every five minutes and posts a `{"text": ...}` message; each kind is sent at most once an hour
(Google spend: once a day). Tune the thresholds with `ALERT_ERROR_RATE`, `ALERT_P95_MS`,
`ALERT_QUEUE_BACKLOG` and `ALERT_GOOGLE_DAILY_USD`. With no URL configured, no alert jobs are
queued.

## Release checklist

- [ ] Database backup/branch created and verified.
- [ ] `prisma migrate deploy` succeeded with the production `DIRECT_URL`.
- [ ] `CORS_ORIGINS` contains the Vercel admin origin and any custom admin domain.
- [ ] `TRUST_PROXY=1` and the reverse proxy forwards `X-Forwarded-For` / `X-Forwarded-Proto`.
- [ ] HTTPS works and the API is not exposed directly on port 4000.
- [ ] `SENTRY_DSN` and `ALERT_WEBHOOK_URL` are set (or deliberately left empty).
- [ ] Admin and API share one parent domain (SameSite=strict cookies are not sent cross-site).
- [ ] `MIN_APP_VERSION` / `LATEST_APP_VERSION` match the current store builds.
- [ ] **Before public release: remove `mock` from `PAYMENT_STORES` and unset `ALLOW_MOCK_STORE`.**
- [ ] The mock store stays enabled only while the client is testing; it grants paid plans without payment.
