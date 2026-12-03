# Routing proof of concept: OSRM + VROOM (Phase 6a)

Self-hosted road routing for Ireland from OpenStreetMap (Geofabrik extract), and route optimisation with VROOM on top of
it. The API uses it through `OSRM_URL` / `VROOM_URL` (Phase 6b); see "Run it on a server" for the public HTTPS setup.

| Service | Image (pinned) | Port (localhost only) | What it does |
|---|---|---|---|
| osrm | `ghcr.io/project-osrm/osrm-backend:v26.4.0` | 5000 | road distances/times, routes, tables, snapping (`/route`, `/table`, `/nearest`) |
| vroom | `ghcr.io/vroom-project/vroom-docker:v1.14.0` | 3000 | best stop order for one or more riders, using OSRM's road times |

Profile: **bicycle** by default (riders), set `OSRM_PROFILE=car` or `foot` in `.env` and run the prepare script again.

## Run it

Needs Docker, ~2 GB free disk, about 8 GB RAM while building the map (not while serving), and a download of ~420 MB.

```bash
cd infra/routing
cp .env.example .env                 # optional: OSRM_PROFILE=bicycle|car|foot
./scripts/prepare-ireland.sh         # download + osrm-extract/partition/customize (10-20 min, once)
docker compose up -d                 # osrm on :5000, vroom on :3000

# check
curl "http://127.0.0.1:5000/route/v1/bike/-6.2603,53.3498;-6.2595,53.3438?overview=false"
curl -s -X POST http://127.0.0.1:3000 -H 'Content-Type: application/json' -d @bench/sample-vroom.json | head -c 300

# benchmark (uses the backend's virtualenv to import the current planner unchanged)
../../backend-py/.venv/bin/python bench/benchmark.py --stops 200 --stops 1000 --stops 2000
docker compose down
```

The benchmark writes `bench/results/bench-<time>.json`. Copy its numbers into `perf.md` ("Phase 6a").

## What the benchmark measures

- 200 (or N) stops: random points in Dublin and inner suburbs (fixed seed), snapped to the nearest road by OSRM, plus a start in the city centre.
- **VROOM**: one rider on a bike, open route; VROOM's own loading/solving times and the request's wall time.
- **Current planner** (`backend-py/app/services/route_planner.py`, imported unchanged):
  - (a) as production runs it at that size: above 60 points it gets no road matrix, so straight-line costs;
  - (b) fed the same OSRM matrix, which separates "better data" from "better solver".
- **Distance**: every order is scored on the same OSRM road matrix, so the km compare like with like.
- **Memory**: `docker stats` of both containers at idle and the peak while solving.

## Updating the map

Geofabrik refreshes the extract daily. `REFRESH=1 ./scripts/prepare-ireland.sh` downloads it again and rebuilds; then `docker compose restart osrm`.

## Run it on a server (HTTPS + shared secret)

Production runs this on a small VM (Oracle Cloud Always Free Ampere A1, 2 OCPU / 12 GB, in London, worked: the pinned
images are multi-arch and have arm64 builds). The API (on Vercel) reaches it over the internet, so the two services stay on
`127.0.0.1` and a Caddy reverse proxy in front of them does two things: HTTPS (a Let's Encrypt certificate, automatic)
and a shared-secret check. Vercel has no fixed outgoing IPs, so an IP allow-list is not an option.

1. Open ports 22, 80 and 443 in the cloud firewall (e.g. the VCN security list) **and** in the VM's own firewall. On
   Oracle's Ubuntu images the iptables `INPUT` chain ends in a `REJECT` rule: insert the 80/443 `ACCEPT` rules *above* it
   (`sudo iptables -I INPUT 5 ...`, then `sudo netfilter-persistent save`). Keep 5000/3000 closed.
2. Pick the hostname. With no domain, `<ip-with-dashes>.sslip.io` (for example `150-230-127-232.sslip.io`) resolves to the
   IP and Caddy can get a certificate for it. Put it in `Caddyfile` (copy `Caddyfile.example`).
3. Create the secret on the VM and keep it out of git: `echo "ROUTING_SECRET=$(openssl rand -hex 32)" > caddy.env && chmod 600 caddy.env`.
4. Start Caddy next to the two services:
   ```bash
   docker run -d --name caddy --restart unless-stopped --network host --env-file caddy.env \
     -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -v caddy_data:/data caddy:2
   ```
   After editing the Caddyfile: `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.
5. Test: a request without the key must answer 401, and with it 200.
   ```bash
   S=$(cut -d= -f2 caddy.env)
   curl -s -o /dev/null -w "%{http_code}\n" https://<host>/vroom/health                       # 401
   curl -s -o /dev/null -w "%{http_code}\n" -H "X-Routing-Key: $S" https://<host>/vroom/health # 200
   ```
6. Backend settings (Vercel project env, never git): `OSRM_URL=https://<host>/osrm`, `VROOM_URL=https://<host>/vroom`
   and `ROUTING_SECRET=<the value in caddy.env>`. The API sends it as `X-Routing-Key` on every OSRM and VROOM call.

Caddy's directive order matters: `handle_path` runs before `respond`, so a `respond ... 401` placed after the proxy
blocks (outside a `handle`) is never reached and leaves the services open. `Caddyfile.example` wraps the proxy blocks in
`handle @ok`, so only a request with the right key is proxied and everything else falls through to the 401.
