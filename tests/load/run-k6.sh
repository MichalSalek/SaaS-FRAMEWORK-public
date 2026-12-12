#!/usr/bin/env bash
# tests/load/run-k6.sh <smoke|inflow|soak|stress|app-smoke|app-peak|app-herd|app-stress>
# Runs tests/load/inflow.js (anonymous visitors) or tests/load/app.js (logged-in users, the app-*
# profiles) with k6 (pinned release binary) against the CI stack that
# tests/ci/run-e2e-local.sh started (CI_FRONTEND_PORT, CI_BACKEND_PORT). Called by run-e2e-local.sh
# when NF_LOAD_PROFILE is set; never point it at production. Results in NF_CI_ARTIFACT_DIR:
# summary.json, summary.html (k6 report), summary.md for soak and stress (tests/load/README.md).
#   stress  STEP_RATE requests/s for STEP_DURATION each, rates from STRESS_RATES, until a step breaks
#           a limit (report.mjs: STRESS_P95_MS, STRESS_MAX_ERRORS, STRESS_MAX_DROPPED)
#   soak    SOAK_VUS visitors for SOAK_DURATION (default 60m), latency and memory per window
#   app-*   seeds users into the disposable database (app-actors.ts), runs app.js, then checks
#           invariants and the backend log (verify.md). Knobs: tests/load/README.md.
# Server metrics: with NF_METRICS_TOKEN set (the backend's throwaway token) the backend's
# /api/v1/internal/metrics is saved after every stress step and every minute of a soak run.
# Metrics go to the local Prometheus by remote write when the monitoring stack answers on
# 127.0.0.1:9090 (Grafana dashboard "Load tests (k6)"); otherwise only the summary.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE="$ROOT/tests/load"
PROFILE=${1:?usage: run-k6.sh smoke|inflow|soak|stress|app-smoke|app-peak|app-herd|app-stress}
OUT=${NF_CI_ARTIFACT_DIR:-$(mktemp -d /tmp/nf-load.XXXXXX)}
# Release binary, not the grafana/k6 image: the GitLab job runs in a container that talks to the host
# Docker, so a bind mount of this checkout would point at a path the host does not have.
K6_VERSION=v2.4.0
K6_SHA256=5a5ecf23529ccf93135bc7e5b0c1cd5126ecf5f2672e22eed1556a0ab74abb87
# /cache is the runner's persistent volume in GitLab (download once); locally ~/.cache.
if [ -d /cache ] && [ -w /cache ]; then K6_DIR="/cache/k6/$K6_VERSION"; else K6_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/nailfolio-k6/$K6_VERSION"; fi
K6="$K6_DIR/k6"
TESTID="nf-${PROFILE}-$(git -C "$ROOT" rev-parse --short=8 HEAD)-$(date +%Y%m%d-%H%M)"
mkdir -p "$OUT"
if [ ! -x "$K6" ]; then
  mkdir -p "$K6_DIR"
  tgz="$K6_DIR/k6.tgz"
  curl -fsSL -o "$tgz" "https://github.com/grafana/k6/releases/download/$K6_VERSION/k6-$K6_VERSION-linux-amd64.tar.gz"
  echo "$K6_SHA256  $tgz" | sha256sum -c - >/dev/null
  tar -xzf "$tgz" -C "$K6_DIR" --strip-components=1 "k6-$K6_VERSION-linux-amd64/k6"
  rm -f "$tgz"
fi

out_args=()
if curl -sf -m 3 -o /dev/null http://127.0.0.1:9090/-/ready; then
  out_args=(--out experimental-prometheus-rw)
  echo "k6: metryki idą do lokalnego Prometheusa (testid=$TESTID)"
else
  echo "k6: monitoring wyłączony, zostaje tylko podsumowanie w $OUT"
fi
export K6_PROMETHEUS_RW_SERVER_URL=http://127.0.0.1:9090/api/v1/write
export K6_PROMETHEUS_RW_TREND_STATS='p(95),p(99),avg'
export K6_NO_USAGE_REPORT=true
BACKEND_URL="http://127.0.0.1:${CI_BACKEND_PORT:?}"

server_metrics() { # <file>: the backend's metrics text, nothing when its endpoint is off
  [ -n "${NF_METRICS_TOKEN:-}" ] || return 0
  curl -sf -m 5 -H "Authorization: Bearer $NF_METRICS_TOKEN" -o "$1" "$BACKEND_URL/api/v1/internal/metrics" || rm -f "$1"
}

SCRIPT="$HERE/inflow.js"
k6run() { # <extra k6 args...>
  FRONTEND_URL="http://127.0.0.1:${CI_FRONTEND_PORT:?}" BACKEND_URL="$BACKEND_URL" LOAD_PEAK_VUS="${LOAD_PEAK_VUS:-30}" \
    "$K6" run --tag testid="$TESTID" "${out_args[@]}" "$@" "$SCRIPT"
}

# Stress: raise the rate step by step until report.mjs says a step broke a limit. <k6 profile of one step>
stress_steps() {
  mkdir -p "$OUT/steps"
  local step=${STEP_DURATION:-60s} step_s rate sampler step_no=0
  case "$step" in *m) step_s=$((${step%m} * 60)) ;; *s) step_s=${step%s} ;; *) echo "STEP_DURATION: Ns albo Nm" >&2; exit 2 ;; esac
  for rate in ${STRESS_RATES:-50 100 200 300 450 600 800 1000 1300}; do
    echo "== krok: $rate na sekundę przez $step"
    # The server is sampled at 4/5 of the step, under load: after the step the pool queue is
    # empty and the event-loop window (reset by every scrape, Prometheus too) shows idle time.
    ( sleep "$((step_s * 4 / 5))"; server_metrics "$OUT/steps/server-$rate.prom" ) &
    sampler=$!
    # APP_STEP_NO: app.js gives every step its own visitor addresses (the steps share the profiles).
    step_no=$((step_no + 1))
    LOAD_PROFILE="$1" STEP_RATE="$rate" STEP_DURATION="$step" STRESS_MAX_VUS="${STRESS_MAX_VUS:-400}" APP_STEP_NO="$step_no" \
      k6run -q --tag step="$rate" --summary-export "$OUT/steps/step-$rate.json" || true
    wait "$sampler" 2>/dev/null || true
    if ! node "$HERE/report.mjs" stress "$OUT" --check-last >/dev/null; then
      echo "== krok $rate przekroczył limit: koniec"
      break
    fi
    sleep "${STEP_PAUSE_S:-10}"
  done
  node "$HERE/report.mjs" stress "$OUT"
}

# Logged-in profiles: fixtures and checks around the k6 run. The database is the stack's throwaway
# Postgres (app-actors.ts refuses any other host).
app_actors() { ( cd "$ROOT/tests" && npx tsx load/app-actors.ts "$@" ); }
run_app() { # <app-smoke|app-peak|app-herd|app-stress>
  export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql://ci:ci@127.0.0.1:${CI_DB_PORT:-55442}/nf_ci}"
  actors="$OUT/actors.json"; watcher=""; local rc=0
  SCRIPT="$HERE/app.js"
  export APP_ACTORS_FILE="$actors" APP_ORIGIN="${APP_ORIGIN:-http://localhost:${CI_FRONTEND_PORT:?}}"
  if [ -n "${CI_BACKEND_LOG:-}" ] && [ -f "$CI_BACKEND_LOG" ]; then
    APP_BACKEND_LOG_OFFSET=$(stat -c %s "$CI_BACKEND_LOG"); export APP_BACKEND_LOG_OFFSET
  fi
  app_actors seed "$actors"
  rm -f "$OUT/db-activity.jsonl" "$OUT/db-activity.jsonl.stop"
  app_actors watch "$OUT/db-activity.jsonl" &
  watcher=$!
  trap 'touch "$OUT/db-activity.jsonl.stop"; app_actors cleanup "$actors" || true' EXIT
  if [ "$1" = app-stress ]; then
    stress_steps app-stress-step || rc=$?
  else
    K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_PORT=-1 K6_WEB_DASHBOARD_EXPORT="$OUT/summary.html" \
      LOAD_PROFILE="$1" k6run --summary-export "$OUT/k6-summary.json" || rc=$?
  fi
  touch "$OUT/db-activity.jsonl.stop"
  wait "$watcher" 2>/dev/null || true
  # The backend writes its after-response effects and log lines a moment after the last answer.
  sleep "${APP_SETTLE_S:-3}"
  app_actors verify "$actors" "$OUT" || rc=$?
  exit "$rc"
}

case "$PROFILE" in
  smoke|inflow)
    K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_PORT=-1 K6_WEB_DASHBOARD_EXPORT="$OUT/summary.html" \
      LOAD_PROFILE="$PROFILE" k6run --summary-export "$OUT/summary.json"
    ;;
  soak)
    mkdir -p "$OUT/server"
    ( while sleep 60; do server_metrics "$OUT/server/$(date +%s).prom"; done ) &
    sampler=$!
    trap 'kill "$sampler" 2>/dev/null || true' EXIT
    server_metrics "$OUT/server/$(date +%s).prom"
    rc=0
    K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_PORT=-1 K6_WEB_DASHBOARD_EXPORT="$OUT/summary.html" \
      LOAD_PROFILE=soak SOAK_VUS="${SOAK_VUS:-${LOAD_PEAK_VUS:-30}}" SOAK_DURATION="${SOAK_DURATION:-60m}" \
      k6run --summary-export "$OUT/k6-summary.json" --out csv="$OUT/k6.csv.gz" || rc=$?
    server_metrics "$OUT/server/$(date +%s).prom"
    node "$HERE/report.mjs" soak "$OUT"
    exit "$rc"
    ;;
  stress)
    stress_steps stress-step
    ;;
  app-smoke|app-peak|app-herd|app-stress)
    run_app "$PROFILE"
    ;;
  *) echo "unknown profile: $PROFILE" >&2; exit 2 ;;
esac
