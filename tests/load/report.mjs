#!/usr/bin/env node
// Reads the results of a stress or soak run (run-k6.sh) and writes summary.json and summary.md.
//   node report.mjs stress <out-dir> [--check-last]  steps/step-<rate>.json (k6 summaries) and
//        steps/server-<rate>.prom (server metrics after the step, optional). With --check-last it
//        exits 3 when the newest step broke a limit, so run-k6.sh stops raising the rate.
//   node report.mjs soak <out-dir>  k6.csv.gz (every sample) and server/<epoch>.prom (optional),
//        cut into windows of SOAK_WINDOW_MIN minutes: latency and memory drift over time.
// Limits (env): STRESS_P95_MS (1000), STRESS_MAX_ERRORS (0.01), STRESS_MAX_DROPPED (0.05).
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';

const [mode, dir] = process.argv.slice(2);
if (!['stress', 'soak'].includes(mode) || !dir) {
  console.error('usage: report.mjs stress|soak <out-dir> [--check-last]');
  process.exit(2);
}
const LIMITS = {
  p95Ms: Number(process.env.STRESS_P95_MS || 1000),
  errors: Number(process.env.STRESS_MAX_ERRORS || 0.01),
  dropped: Number(process.env.STRESS_MAX_DROPPED || 0.05),
};
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);

// --- server metrics (Prometheus text of /metrics, our names with the nf_ or bv_ prefix) ---
function serverSnapshot(file) {
  if (!existsSync(file)) return null;
  const values = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^(?:nf|bv)_([a-z_]+)(\{[^}]*\})? ([0-9.eE+-]+)$/.exec(line);
    if (!m) continue;
    const [, name, labels = '', value] = m;
    if (name === 'nodejs_eventloop_lag_seconds' && labels.includes('quantile="0.99"')) values.eventLoopP99Ms = Number(value) * 1000;
    if (name === 'nodejs_eventloop_lag_seconds' && labels.includes('quantile="1"')) values.eventLoopMaxMs = Number(value) * 1000;
    if (name === 'process_memory_bytes' && labels.includes('kind="rss"')) values.rssMb = Number(value) / 2 ** 20;
    if (name === 'process_memory_bytes' && labels.includes('kind="heap_used"')) values.heapUsedMb = Number(value) / 2 ** 20;
    if (name === 'process_cpu_seconds_total') values.cpuSeconds = Number(value);
    if (name === 'db_pool_waiting') values.poolWaiting = Number(value);
    if (name === 'db_pool_in_use') values.poolInUse = Number(value);
  }
  return Object.keys(values).length ? values : null;
}

// --- stress ---
function stepResult(rate) {
  const s = JSON.parse(readFileSync(join(dir, 'steps', `step-${rate}.json`), 'utf8')).metrics;
  const reqs = s.http_reqs ?? { count: 0, rate: 0 };
  const iterations = s.iterations?.count ?? 0;
  const dropped = s.dropped_iterations?.count ?? 0;
  const result = {
    rate,
    rps: round(reqs.rate),
    p95Ms: round(s.http_req_duration?.['p(95)']),
    p99Ms: round(s.http_req_duration?.['p(99)']),
    errorRate: round(s.http_req_failed?.value ?? 0, 4),
    rateLimited: round(s.rate_limited?.value ?? 0, 4),
    droppedShare: round(dropped / Math.max(1, iterations + dropped), 4),
    vusMax: s.vus_max?.max ?? s.vus_max?.value ?? null,
    server: serverSnapshot(join(dir, 'steps', `server-${rate}.prom`)),
  };
  const broken = [];
  if (result.p95Ms > LIMITS.p95Ms) broken.push(`p95 ${result.p95Ms} ms > ${LIMITS.p95Ms} ms`);
  if (result.errorRate > LIMITS.errors) broken.push(`błędy ${(result.errorRate * 100).toFixed(1)}% > ${LIMITS.errors * 100}%`);
  if (result.droppedShare > LIMITS.dropped) {
    broken.push(`k6 nie nadążył z ${(result.droppedShare * 100).toFixed(0)}% iteracji (serwer za wolny, brak VU)`);
  }
  return { ...result, broken };
}

// The first thing that looked saturated on the server at the breaking step.
function bottleneck(step, previous) {
  const s = step.server;
  if (!s) return 'brak metryk serwera (endpoint metryk wyłączony): patrz p95 i błędy';
  if (s.poolWaiting > 0) return `pula połączeń z bazą: ${s.poolWaiting} żądań czeka na połączenie`;
  if (s.eventLoopP99Ms > 100) return `pętla zdarzeń Node (CPU procesu): opóźnienie p99 ${round(s.eventLoopP99Ms)} ms`;
  if (step.rateLimited > 0.2) return `limiter żądań: ${(step.rateLimited * 100).toFixed(0)}% odpowiedzi 429`;
  if (previous?.server && s.rssMb > previous.server.rssMb * 1.5) return `pamięć procesu rośnie: RSS ${round(s.rssMb)} MB`;
  return 'serwer nie pokazuje nasycenia: wąskie gardło poza procesem (baza, dysk, sieć, k6)';
}

function stress() {
  const rates = readdirSync(join(dir, 'steps'))
    .map(f => /^step-(\d+)\.json$/.exec(f)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
  const steps = rates.map(stepResult);
  const brokenIndex = steps.findIndex(s => s.broken.length);
  const breaking = brokenIndex >= 0 ? steps[brokenIndex] : null;
  const lastGood = brokenIndex > 0 ? steps[brokenIndex - 1] : brokenIndex < 0 ? steps.at(-1) : null;
  const summary = {
    profile: 'stress',
    limits: LIMITS,
    steps,
    breakingPoint: breaking ? { rate: breaking.rate, rps: breaking.rps, vus: breaking.vusMax, reasons: breaking.broken } : null,
    lastGood: lastGood ? { rate: lastGood.rate, rps: lastGood.rps, p95Ms: lastGood.p95Ms } : null,
    bottleneck: breaking ? bottleneck(breaking, steps[brokenIndex - 1]) : null,
  };
  const md = [
    '# Test przeciążeniowy (stress)',
    '',
    '| Żądań/s (cel) | Żądań/s | p95 ms | p99 ms | Błędy | 429 | Pominięte | Pętla p99 ms | RSS MB | Pula czeka |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...steps.map(s =>
      `| ${s.rate} | ${s.rps} | ${s.p95Ms} | ${s.p99Ms} | ${(s.errorRate * 100).toFixed(1)}% | ${(s.rateLimited * 100).toFixed(0)}% | ` +
        `${(s.droppedShare * 100).toFixed(0)}% | ${round(s.server?.eventLoopP99Ms) ?? '–'} | ${round(s.server?.rssMb) ?? '–'} | ${s.server?.poolWaiting ?? '–'} |`,
    ),
    '',
    breaking
      ? `**Punkt załamania: ${breaking.rate} żądań/s** (${breaking.broken.join('; ')}). Ostatni dobry krok: ${lastGood ? `${lastGood.rate} żądań/s, p95 ${lastGood.p95Ms} ms` : 'brak'}. Pierwsze wąskie gardło: ${summary.bottleneck}.`
      : `Bez załamania do ${steps.at(-1)?.rate ?? 0} żądań/s: podnieś STRESS_RATES.`,
  ].join('\n');
  return { summary, md, failedLast: Boolean(steps.at(-1)?.broken.length) };
}

// --- soak ---
async function soak() {
  const windowMs = Number(process.env.SOAK_WINDOW_MIN || 5) * 60_000;
  const windows = new Map();
  const at = t => {
    const key = Math.floor(t / windowMs);
    if (!windows.has(key)) windows.set(key, { durations: [], failed: 0, requests: 0 });
    return windows.get(key);
  };
  const lines = createInterface({ input: createReadStream(join(dir, 'k6.csv.gz')).pipe(createGunzip()) });
  let header = null;
  for await (const line of lines) {
    const cells = line.split(',');
    if (!header) { header = Object.fromEntries(cells.map((c, i) => [c, i])); continue; }
    const name = cells[header.metric_name];
    if (name !== 'http_req_duration' && name !== 'http_req_failed') continue;
    const w = at(Number(cells[header.timestamp]) * 1000);
    if (name === 'http_req_duration') { w.durations.push(Number(cells[header.metric_value])); w.requests += 1; }
    else if (cells[header.metric_value] === '1') w.failed += 1;
  }
  const p = (arr, q) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
  const keys = [...windows.keys()].sort((a, b) => a - b);
  const serverDir = join(dir, 'server');
  const samples = existsSync(serverDir)
    ? readdirSync(serverDir).filter(f => /^\d+\.prom$/.test(f)).map(f => ({ t: Number(f.split('.')[0]) * 1000, s: serverSnapshot(join(serverDir, f)) })).filter(x => x.s)
    : [];
  const rows = keys.map((key, i) => {
    const w = windows.get(key);
    const inWindow = samples.filter(x => Math.floor(x.t / windowMs) === key);
    const last = inWindow.at(-1)?.s;
    return {
      minute: round(i * (windowMs / 60_000), 1),
      rps: round(w.requests / (windowMs / 1000)),
      p95Ms: round(p(w.durations, 0.95)),
      p99Ms: round(p(w.durations, 0.99)),
      errorRate: round(w.failed / Math.max(1, w.requests), 4),
      rssMb: round(last?.rssMb),
      heapUsedMb: round(last?.heapUsedMb),
      eventLoopP99Ms: round(last?.eventLoopP99Ms),
    };
  });
  // The first and the last window are partial (ramp, shutdown): compare the second with the one before last.
  const full = rows.length > 3 ? rows.slice(1, -1) : rows;
  const first = full[0];
  const last = full.at(-1);
  const drift = {
    p95Ratio: first && last && first.p95Ms ? round(last.p95Ms / first.p95Ms, 2) : null,
    rssGrowthMb: first?.rssMb != null && last?.rssMb != null ? round(last.rssMb - first.rssMb) : null,
    heapGrowthMb: first?.heapUsedMb != null && last?.heapUsedMb != null ? round(last.heapUsedMb - first.heapUsedMb) : null,
  };
  const warnings = [];
  if (drift.p95Ratio > 1.5) warnings.push(`p95 wzrosło ${drift.p95Ratio}× od początku`);
  if (first?.heapUsedMb && drift.heapGrowthMb > first.heapUsedMb * 0.5) warnings.push(`sterta urosła o ${drift.heapGrowthMb} MB (możliwy wyciek pamięci)`);
  const summary = { profile: 'soak', windowMin: windowMs / 60_000, windows: rows, drift, warnings };
  const md = [
    '# Test wytrzymałościowy (soak)',
    '',
    '| Minuta | Żądań/s | p95 ms | p99 ms | Błędy | RSS MB | Sterta MB | Pętla p99 ms |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${r.minute} | ${r.rps} | ${r.p95Ms} | ${r.p99Ms} | ${(r.errorRate * 100).toFixed(2)}% | ${r.rssMb ?? '–'} | ${r.heapUsedMb ?? '–'} | ${r.eventLoopP99Ms ?? '–'} |`),
    '',
    `Dryf: p95 ×${drift.p95Ratio ?? '?'}, RSS ${drift.rssGrowthMb ?? '?'} MB, sterta ${drift.heapGrowthMb ?? '?'} MB. ` +
      (warnings.length ? `**Uwaga:** ${warnings.join('; ')}.` : 'Bez oznak degradacji.'),
  ].join('\n');
  return { summary, md, failedLast: false };
}

const { summary, md, failedLast } = mode === 'stress' ? stress() : await soak();
writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(dir, 'summary.md'), `${md}\n`);
console.log(md);
if (process.argv.includes('--check-last') && failedLast) process.exit(3);
