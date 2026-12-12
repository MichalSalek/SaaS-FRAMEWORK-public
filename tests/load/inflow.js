// k6 scenarios on the disposable CI stack (never production). Run through tests/load/run-k6.sh,
// which run-e2e-local.sh calls after starting the stack like the e2e job; it passes:
//   FRONTEND_URL, BACKEND_URL  addresses of the CI stack
//   LOAD_PROFILE               smoke | inflow | soak | stress-step (tests/load/README.md)
// Groups (tag `page`) keep the latency of each kind of request separate in Grafana and in the summary.
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const FRONTEND = __ENV.FRONTEND_URL;
const BACKEND = __ENV.BACKEND_URL;
const PROFILE = __ENV.LOAD_PROFILE || 'smoke';
const PEAK = Number(__ENV.LOAD_PEAK_VUS || 30);

// Every VU comes from 127.0.0.1, and the backend limiter keys on the trusted client IP. The load
// jobs start the backend with TRUSTED_PROXY_DEPTH=1 (CI_LOAD_SPREAD_IPS, tests/ci/e2e-env.sh) and
// each VU sends its own X-Forwarded-For, so the limiter sees many visitors as in production. A 429
// still counts as an expected API status (the limiter working, not an outage); its share is
// reported as rate_limited.
const rateLimited = new Rate('rate_limited');
const API_OK = http.expectedStatuses(200, 429);
const VISITOR_IP = `10.${(__VU >> 16) & 255}.${(__VU >> 8) & 255}.${__VU & 255}`;

const PROFILES = {
  smoke: { executor: 'constant-vus', vus: 1, duration: '1m' },
  inflow: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '1m', target: PEAK },       // visitors arrive
      { duration: '2m', target: PEAK },       // steady traffic
      { duration: '20s', target: PEAK * 3 },  // spike: a post or a newsletter goes out
      { duration: '1m', target: PEAK * 3 },
      { duration: '30s', target: 0 },         // traffic fades
    ],
    gracefulRampDown: '20s',
  },
  // Endurance: moderate constant traffic for a long time; drift of latency and memory is the result.
  soak: { executor: 'constant-vus', vus: Number(__ENV.SOAK_VUS || PEAK), duration: __ENV.SOAK_DURATION || '60m' },
  // One step of the stress test: a fixed number of requests per second (open model, no think time).
  // run-k6.sh raises STEP_RATE step by step until a step breaks a limit (report.mjs decides).
  'stress-step': {
    executor: 'constant-arrival-rate',
    rate: Number(__ENV.STEP_RATE || 10),
    timeUnit: '1s',
    duration: __ENV.STEP_DURATION || '60s',
    preAllocatedVUs: Math.min(Number(__ENV.STEP_RATE || 10) * 2, Number(__ENV.STRESS_MAX_VUS || 400)),
    maxVUs: Number(__ENV.STRESS_MAX_VUS || 400),
    exec: 'single',
  },
};

// Starting thresholds, set after the pilot runs on the CI machine (tests/load/README.md).
// A breach fails the job; the job is allow_failure, so it reports without blocking deploys.
// The stress steps have no thresholds: report.mjs compares each step with STRESS_P95_MS and the limits.
export const options = {
  scenarios: { visitors: PROFILES[PROFILE] },
  thresholds: PROFILE === 'stress-step' ? {} : {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{page:landing}': ['p(95)<1500'],
    'http_req_duration{page:marketing}': ['p(95)<1500'],
    'http_req_duration{page:api}': ['p(95)<500'],
    'http_req_duration{page:health}': ['p(95)<300'],
    'http_req_failed{page:landing}': ['rate<0.01'],
    'http_req_failed{page:marketing}': ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

const HEADERS = { 'X-Forwarded-For': VISITOR_IP };
const get = (url, page) => http.get(url, { headers: HEADERS, tags: { page }, redirects: 5, timeout: '30s' });
const getApi = (url, page) => {
  const r = http.get(url, { headers: HEADERS, tags: { page }, timeout: '30s', responseCallback: API_OK });
  rateLimited.add(r.status === 429);
  return r;
};

// A visitor: landing, a marketing page, an API read and the health probes, with reading pauses.
export default function visitor() {
  group('landing', () => {
    const r = get(`${FRONTEND}/`, 'landing');
    check(r, { 'landing 200': x => x.status === 200, 'landing has title': x => /<title[^>]*>[^<]*Nailfolio/.test(x.body || '') });
  });
  sleep(1 + Math.random() * 2);
  group('marketing', () => {
    const path = ['/pricing', '/for-stylists', '/for-clients', '/blog'][Math.floor(Math.random() * 4)];
    check(get(`${FRONTEND}${path}`, 'marketing'), { 'marketing 200': x => x.status === 200 });
  });
  sleep(1 + Math.random() * 2);
  group('api', () => {
    check(getApi(`${BACKEND}/api/v1/feature-flags`, 'api'), { 'feature flags 200 or 429': x => x.status === 200 || x.status === 429 });
  });
  group('health', () => {
    check(getApi(`${BACKEND}/api/health-check`, 'health'), {
      'backend APP_OK or 429': x => x.status === 429 || (x.body || '').includes('"status":"APP_OK"'),
    });
    check(get(`${FRONTEND}/api/health/`, 'health'), { 'frontend ok': x => (x.body || '').includes('"ok":true') });
  });
  sleep(2 + Math.random() * 3);
}

const MARKETING = ['/pricing', '/for-stylists', '/for-clients', '/blog'];
// Stress: one request per iteration, weighted like the journey (landing 35%, marketing 35%, API 20%,
// health 10%), so the requests per second equal the step rate.
export function single() {
  const roll = Math.random();
  if (roll < 0.35) check(get(`${FRONTEND}/`, 'landing'), { 'landing 200': x => x.status === 200 });
  else if (roll < 0.7) check(get(`${FRONTEND}${MARKETING[Math.floor(Math.random() * 4)]}`, 'marketing'), { 'marketing 200': x => x.status === 200 });
  else if (roll < 0.9) check(getApi(`${BACKEND}/api/v1/feature-flags`, 'api'), { 'feature flags 200 or 429': x => x.status === 200 || x.status === 429 });
  else check(getApi(`${BACKEND}/api/health-check`, 'health'), { 'backend health 200 or 429': x => x.status === 200 || x.status === 429 });
}
