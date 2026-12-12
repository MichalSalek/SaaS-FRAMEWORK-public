# Load tests (k6)

Every load test runs against a **disposable CI stack**: PostgreSQL 16, Mailpit and production builds of
the backend and the frontend, started by the same scripts as the browser e2e job. They are never pointed
at production, where the hosting limits and the customers are real.

| File | What it does |
|---|---|
| `inflow.js` | k6 scenarios for anonymous visitors: home page, marketing pages, public API, health checks |
| `app.js` | k6 scenarios for **signed-in** stylists and clients: reads and writes through the API |
| `app-actors.ts` | seeds test accounts with live sessions into the disposable database, samples database connections during the run, then checks data consistency and cleans up |
| `run-k6.sh` | runs k6 (a pinned release binary verified by SHA-256) against the CI stack |
| `report.mjs` | turns `stress` and `soak` results into a table with the breaking point and the drift over time |
| `latency-proxy.mjs` | delays traffic between the backend and PostgreSQL (`NF_DB_LATENCY_MS`), so a local database behaves like one in another data centre |

k6 simulates **virtual users** (VUs): each is a loop that sends requests the way a browser would.

## Anonymous traffic

| Profile | What it does | Duration |
|---|---|---|
| `smoke` | 1 VU for one minute: does the scenario work | 1 min |
| `inflow` | ramp to `LOAD_PEAK_VUS` (30) in a minute, 2 minutes steady, a ×3 spike (posts, newsletter), ramp down | ~6 min |
| `stress` | a fixed request rate per minute, then higher (50, 100, 200 … 1300) until a step breaks a limit; the result is the **breaking point** and the first bottleneck | 5–15 min |
| `soak` | `SOAK_VUS` (30) visitors for `SOAK_DURATION` (60 min); the result is the **drift** of latency and memory in 5-minute windows | 60 min |

Step limits for `stress`: `STRESS_P95_MS` (1000 ms), `STRESS_MAX_ERRORS` (1% errors) and
`STRESS_MAX_DROPPED` (5% of planned iterations k6 could not start because every VU was waiting on the
server). `inflow` and `soak` thresholds live in `inflow.js`: errors below 1%, page p95 below 1.5 s, API
below 0.5 s, health below 0.3 s.

## Signed-in traffic

The anonymous profiles never touch sessions, the connection pool, transactions or row locks. The `app-*`
profiles do: signed-in stylists and clients read and write at the same time.

| Profile | What it does |
|---|---|
| `app-smoke` | up to 3 users for `APP_DURATION` (30 s) |
| `app-peak` | ramp to `APP_USERS`, hold, a ×`APP_SPIKE` spike, ramp down |
| `app-herd` | everyone opens the app almost at once, in `APP_WAVES` waves with random jitter (as after a push notification) |
| `app-stress` | a fixed action rate per step, raised until a step breaks a limit |

A client opens the app (four parallel reads), browses her stylist's gallery, likes and unlikes a photo,
opens favourites, starts an inspiration session, sends a message and opens the conversation. A stylist
opens the app, lists sessions, records a client visit, reads visits and opens a conversation. An
anonymous visitor opens a public profile; each such visit has its own IP address, so every view is
counted and all of them write the same stylist row. `APP_STYLISTS=1` with a high
`APP_PROFILE_VIEW_SHARE` is the "one profile went viral" scenario.

After the run `app-actors.ts verify` writes `verify.md` and fails the job when:

- a counter stored on an account differs from the counted rows (likes, gallery),
- a pair has more than one open session,
- the number of visits, messages or profile views confirmed with a 2xx response differs from the rows
  in the database,
- any 5xx or unexpected 4xx response occurred,
- the backend log shows a deadlock (40P01), a serialization failure (40001), a transaction start
  timeout (P2028), an exhausted pool or an unhandled error.

It also reports p95 per action, database transactions per request and connection maxima (active, idle
in transaction, waiting on a lock, longest transaction). `app-actors.ts` refuses any database host other
than `127.0.0.1`, `localhost` or the CI service `postgres`; test accounts use
`load-<marker>-…@example.com` and are deleted afterwards.

### Why the database latency is injected

A local PostgreSQL answers in a fraction of a millisecond, so the queue for the connection pool barely
forms. In production the backend and the database run in different data centres. The 6 ms one-way
delay was measured, not assumed: on production, with a test account and 45 sequential requests, a
signed-in read took a median 69.9 ms longer than the same read without a session, and the two differ
by six database queries. One query therefore costs about 11.7 ms, roughly 6 ms each way. The measurement
has to be repeated whenever the backend or the database changes region.

### What the signed-in tests changed

The first signed-in run (2 ms latency, pool of 5) broke at 72 requests/s, and the herd
profile ended with HTTP 409 conflicts for 2% of messages. With the measured latency the comparison
before and after the fixes was:

| Measure | Before (pool 5, message send under SERIALIZABLE) | After (pool 10, message send under row locks) |
|---|---|---|
| `app-stress`, last good step | 33 requests/s, p95 483 ms | 68 requests/s, p95 290 ms |
| `app-stress`, breaking point | 35 requests/s (p95 5.3 s) | 74 requests/s (p95 1.8 s) |
| `app-herd`, 300 people within 2 s | 24% of messages answered 409 | no 409 conflicts, message p95 1.0 s (was 2.3 s) |
| database queries per request | about 10 | 8.0 |

A pool of 20 sustained 128 requests/s in the same test but, with the old send path, produced the first
409s; the choice of 10 and the conditions for raising it are documented in
`web-1/src/application/db/database-pool.config.ts`. The data was consistent after every run. The
signed-in jobs carry their own regression thresholds (2500 ms for the peak, 3000 ms for the herd), so a
red job means a regression against this measurement. The numbers describe the CI machine and stack,
not production traffic: compare runs with each other, before and after a change.

## Rate limiter

The backend limits requests per IP address (100 per 10 s, health checks 50 per 10 s) and deliberately
ignores a forged `X-Forwarded-For`. Load jobs set `CI_LOAD_SPREAD_IPS=1`: the disposable backend then
trusts one proxy hop and every VU sends its own address, so the limiter sees many visitors instead of
one `127.0.0.1`. A 429 remains expected and is counted separately as `rate_limited`.

## Running

The jobs live in the nightly stage of [`.gitlab-ci.yml`](../../.gitlab-ci.yml) and are started by hand
with variables such as `SOAK_DURATION`, `STRESS_RATES` or `LOAD_PEAK_VUS`; one load test runs at a time.
Locally the private CI wrapper builds the stack and calls `run-k6.sh`, for example
`NF_LOAD_PROFILE=app-peak APP_STYLISTS=10 APP_CLIENTS=190`. Results (`summary.md`, `summary.json`,
`summary.html`, `verify.md`) land in `NF_CI_ARTIFACT_DIR`. When a local Prometheus answers on
`127.0.0.1:9090`, k6 also streams its metrics there for a Grafana dashboard.
