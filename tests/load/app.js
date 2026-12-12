// k6 scenarios of LOGGED-IN traffic on the disposable CI stack (never production): clients and
// stylists with real sessions read and write through the API, so the database pool, row locks and
// transactions are under load (inflow.js covers anonymous visitors only). Run through
// tests/load/run-k6.sh app-<profile>; actors come from tests/load/app-actors.ts seed.
//
//   BACKEND_URL, APP_ORIGIN   backend address and the CORS origin of the stack
//   APP_ACTORS_FILE           actors.json written by the seeder (tokens, ids, API routes)
//   LOAD_PROFILE              app-smoke | app-peak | app-herd | app-stress-step
//   APP_USERS                 users online at the peak (default: every seeded actor)
//   APP_THINK_MIN/MAX         pause between actions in seconds (default 0.5–3; the jitter)
//   APP_SHARED_IP=1           all users behind one address (a salon's Wi-Fi) instead of one each
// Profile knobs are next to each profile below. A new action: add a function to CLIENT_ACTIONS or
// STYLIST_ACTIONS and its route to ROUTE_KEYS in app-actors.ts.
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BACKEND = __ENV.BACKEND_URL;
const ORIGIN = __ENV.APP_ORIGIN;
const PROFILE = __ENV.LOAD_PROFILE || 'app-smoke';
const ACTORS = JSON.parse(open(__ENV.APP_ACTORS_FILE));
const R = ACTORS.routes;
const POPULATION = ACTORS.stylists.length + ACTORS.clients.length;
const num = (name, fallback) => (__ENV[name] === undefined || __ENV[name] === '' ? fallback : Number(__ENV[name]));
const USERS = num('APP_USERS', POPULATION);
const THINK_MIN = num('APP_THINK_MIN', 0.5);
const THINK_MAX = num('APP_THINK_MAX', 3);

const rateLimited = new Rate('rate_limited');
const serverErrors = new Counter('server_errors');
const unexpected = new Counter('unexpected_status');
const ackedVisits = new Counter('acked_visit_created');
const ackedMessages = new Counter('acked_message_sent');
const ackedLikes = new Counter('acked_like_added');
const ackedViews = new Counter('acked_profile_view');

// 429 is the limiter working, not an outage: expected, and reported as rate_limited.
const EXPECTED = http.expectedStatuses({ min: 200, max: 299 }, 429);

const PROFILES = {
  'app-smoke': { executor: 'constant-vus', vus: Math.min(3, USERS), duration: __ENV.APP_DURATION || '30s' },
  // Users arrive, stay, a spike multiplies them, traffic fades. More users than seeded actors means
  // two devices of one account.
  'app-peak': {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: __ENV.APP_RAMP || '30s', target: USERS },
      { duration: __ENV.APP_HOLD || '2m', target: USERS },
      { duration: '10s', target: Math.round(USERS * num('APP_SPIKE', 2)) },
      { duration: __ENV.APP_SPIKE_HOLD || '45s', target: Math.round(USERS * num('APP_SPIKE', 2)) },
      { duration: '20s', target: 0 },
    ],
    gracefulRampDown: '20s',
  },
  // Thundering herd: every user opens the app at the same moment (a push notification, a newsletter),
  // spread only by APP_JITTER_MS; APP_WAVES waves, one every APP_WAVE_EVERY seconds.
  'app-herd': {
    executor: 'per-vu-iterations',
    vus: USERS,
    iterations: num('APP_WAVES', 6),
    maxDuration: `${num('APP_WAVES', 6) * num('APP_WAVE_EVERY', 20) + 120}s`,
    exec: 'herd',
  },
  // One step of the stress test: a fixed number of single actions per second (open model).
  'app-stress-step': {
    executor: 'constant-arrival-rate',
    rate: num('STEP_RATE', 10),
    timeUnit: '1s',
    duration: __ENV.STEP_DURATION || '60s',
    preAllocatedVUs: Math.min(num('STEP_RATE', 10) * 2, num('STRESS_MAX_VUS', 400)),
    maxVUs: num('STRESS_MAX_VUS', 400),
    exec: 'single',
  },
};

// Every request carries the tag `page` = its action. A threshold per tag is how k6 puts that
// action's latency into the summary; these never fail (the real limits are below them).
const PAGES = ['get-current', 'unread-count', 'sessions', 'pairs', 'notifications', 'conversations', 'gallery',
  'favorites', 'like', 'unlike', 'session-create', 'message', 'visit-create', 'visits', 'thread', 'thread-older',
  'public-profile', 'profile-view'];
const perPage = Object.fromEntries(PAGES.map(page => [`http_req_duration{page:${page}}`, ['p(95)<600000']]));

export const options = {
  scenarios: { users: PROFILES[PROFILE] },
  thresholds: PROFILE === 'app-stress-step' ? perPage : {
    ...perPage,
    http_req_failed: ['rate<0.01'],
    http_req_duration: [`p(95)<${num('APP_P95_MS', 1500)}`],
    server_errors: ['count<1'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

// The actor of this virtual user. Roles keep the seeded proportion (stylists first).
const actor = () => {
  const index = (exec.vu.idInTest - 1) % POPULATION;
  return index < ACTORS.stylists.length
    ? { role: 'stylist', ...ACTORS.stylists[index] }
    : { role: 'client', ...ACTORS.clients[index - ACTORS.stylists.length] };
};
const pick = list => list[Math.floor(Math.random() * list.length)];
const think = () => sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));

const headers = me => ({
  Authorization: `Bearer ${me.token}`,
  Origin: ORIGIN,
  'Content-Type': 'application/json',
  'X-Forwarded-For': __ENV.APP_SHARED_IP === '1'
    ? '10.200.0.1'
    : `10.${(exec.vu.idInTest >> 16) & 255}.${(exec.vu.idInTest >> 8) & 255}.${exec.vu.idInTest & 255}`,
});
// `business` = an answer that is correct for a random action and not a fault of the server, e.g.
// liking a photo that is already liked: { status: 400, event: 'RECORD_ALREADY_IN_FAVORITES' }.
const params = (me, page, business) => ({
  headers: headers(me),
  tags: { page },
  timeout: '60s',
  responseCallback: business ? http.expectedStatuses({ min: 200, max: 299 }, 429, business.status) : EXPECTED,
});

let reported = 0;
const record = (response, page, business) => {
  rateLimited.add(response.status === 429);
  const success = response.status >= 200 && response.status < 300;
  const ok = success || response.status === 429 ||
    (business !== undefined && response.status === business.status && String(response.body).includes(`"${business.event}"`));
  if (response.status >= 500 || response.status === 0) {
    serverErrors.add(1, { page });
  } else if (!ok) {
    unexpected.add(1, { page });
  }
  if (!ok && reported < 3) {
    reported += 1;
    console.error(`${page}: status ${response.status} ${String(response.body).slice(0, 300)}`);
  }
  check(response, { [`${page} answered`]: () => ok });
  return success;
};
const get = (me, path, page) => record(http.get(`${BACKEND}${path}`, params(me, page)), page);
const post = (me, path, body, page, business) =>
  record(http.post(`${BACKEND}${path}`, JSON.stringify(body), params(me, page, business)), page, business);
// A page load fires its requests at once, like the browser does.
const batch = (me, requests) => {
  const responses = http.batch(requests.map(([path, page]) => ['GET', `${BACKEND}${path}`, null, params(me, page)]));
  responses.forEach((response, i) => record(response, requests[i][1]));
};

// A conversation left open on the screen: the newest window is what the app polls; now and then
// the older window is loaded too (the app refreshes older windows on a slower clock).
const OLDER_WINDOW_SHARE = num('APP_OLDER_WINDOW_SHARE', 0.15);
const thread = (me, pairId) => {
  const path = `${R.MESSAGING_GET_THREAD}?pair_id=${pairId}`;
  const live = http.get(`${BACKEND}${path}`, params(me, 'thread'));
  if (!record(live, 'thread') || Math.random() >= OLDER_WINDOW_SHARE) return;
  const cursor = live.json('data.next_cursor') || live.json('next_cursor');
  if (cursor) get(me, `${path}&cursor=${encodeURIComponent(cursor)}`, 'thread-older');
};
// A public profile opened by a visitor who is not logged in: the profile read, then the view
// counter. Only a first view from an address counts (per profile, per day), so every request gets
// an address of its own and each one is counted: a wave of new visitors writes the same
// StylistAccount row. The address is unique per stress step (each step is a separate k6 process
// over the SAME profiles: APP_STEP_NO), per VU (12 bits) and per view of that VU (12 bits). A VU
// past its 4095th view (or VU number 4096 and up) only reads, so "acknowledged = counted" holds for a run of any length.
const STEP_OCTET = 11 + (Number(__ENV.APP_STEP_NO || 0) % 115);
let visitorSerial = 0;
const profileView = stylistAccountId => {
  visitorSerial += 1;
  const vu = exec.vu.idInTest & 4095;
  const visitor = {
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-Forwarded-For': `${STEP_OCTET}.${vu >> 4}.${((vu & 15) << 4) | ((visitorSerial >> 8) & 15)}.${visitorSerial & 255}`,
    },
    timeout: '60s',
    responseCallback: EXPECTED,
  };
  record(http.get(`${BACKEND}${R.ACCOUNT_GET_PUBLIC_PROFILE}?identifier=${stylistAccountId}`,
    { ...visitor, tags: { page: 'public-profile' } }), 'public-profile');
  if (visitorSerial > 4095 || exec.vu.idInTest > 4095) return;
  const counted = http.post(`${BACKEND}${R.ACCOUNT_INCREMENT_VIEW}`, JSON.stringify({ stylist_account_id: stylistAccountId }),
    { ...visitor, tags: { page: 'profile-view' } });
  if (record(counted, 'profile-view')) ackedViews.add(1);
};

const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

const CLIENT_ACTIONS = {
  open: me => batch(me, [
    [R.SESSION_GET_CURRENT, 'get-current'],
    [R.NOTIFICATIONS_GET_UNREAD_COUNT, 'unread-count'],
    [R.SESSION_CONTAINER_GET_MY, 'sessions'],
    [R.PAIRING_GET_MY_PAIRS, 'pairs'],
  ]),
  gallery: me => get(me, `${R.GALLERY_GET_FOR_PAIRED_CLIENT}?stylist_account_id=${me.stylistAccountId}`, 'gallery'),
  like: me => {
    const liked = post(me, R.FAVORITE_ADD_RECORD, { gallery_record_id: pick(me.recordIds) }, 'like',
      { status: 400, event: 'RECORD_ALREADY_IN_FAVORITES' });
    if (liked) ackedLikes.add(1);
  },
  unlike: me => post(me, R.FAVORITE_REMOVE_RECORD, { gallery_record_id: pick(me.recordIds) }, 'unlike'),
  favorites: me => get(me, R.FAVORITE_GET_RECORDS, 'favorites'),
  thread: me => thread(me, me.pairId),
  profile: me => profileView(me.stylistAccountId),
  session: me => post(me, R.SESSION_CONTAINER_CREATE, { stylist_account_id: me.stylistAccountId }, 'session-create'),
  message: me => {
    // Unique text: the backend answers a repeated identical message within a few seconds with the
    // first one (double-submit protection), which would count as acknowledged without a new row.
    if (post(me, R.MESSAGING_SEND, { pair_id: me.pairId, content: `load ${exec.vu.idInTest}-${Date.now()}-${Math.random()}` }, 'message')) {
      ackedMessages.add(1);
    }
  },
};
const STYLIST_ACTIONS = {
  open: me => batch(me, [
    [R.SESSION_GET_CURRENT, 'get-current'],
    [R.NOTIFICATIONS_GET_UNREAD_COUNT, 'unread-count'],
    [R.NOTIFICATIONS_GET_RECENT, 'notifications'],
    [R.PAIRING_GET_MY_PAIRS, 'pairs'],
    [R.MESSAGING_GET_CONVERSATIONS, 'conversations'],
  ]),
  sessions: me => get(me, R.SESSION_CONTAINER_GET_MY, 'sessions'),
  visit: me => {
    if (post(me, R.CREATE_MANUAL_VISIT, { client_user_id: pick(me.clientUserIds), visit_date: yesterday(), service_note: `load ${Date.now()}-${Math.random()}` }, 'visit-create')) {
      ackedVisits.add(1);
    }
  },
  visits: me => get(me, `${R.GET_CLIENT_VISITS}?client_user_id=${pick(me.clientUserIds)}`, 'visits'),
  thread: me => thread(me, pick(me.pairIds)),
};
// How often each action is drawn. APP_WRITE_SHARE (0–1) scales the writes against the reads.
const WRITE_SHARE = num('APP_WRITE_SHARE', 0.35);
// Open-conversation reads against the other reads (0 switches the action off).
const THREAD_WEIGHT = (1 - WRITE_SHARE) * num('APP_THREAD_SHARE', 0.5);
const MIX = {
  client: [
    ['gallery', 1 - WRITE_SHARE], ['favorites', (1 - WRITE_SHARE) / 2], ['open', (1 - WRITE_SHARE) / 2],
    ['thread', THREAD_WEIGHT],
    ['like', WRITE_SHARE * 0.4], ['unlike', WRITE_SHARE * 0.2], ['session', WRITE_SHARE * 0.2], ['message', WRITE_SHARE * 0.2],
    // APP_PROFILE_VIEW_SHARE (default 0.1): anonymous visits of the stylist's public profile.
    ['profile', num('APP_PROFILE_VIEW_SHARE', 0.1)],
  ],
  stylist: [
    ['sessions', (1 - WRITE_SHARE) / 2], ['visits', (1 - WRITE_SHARE) / 2], ['open', (1 - WRITE_SHARE) / 2],
    ['thread', THREAD_WEIGHT],
    ['visit', WRITE_SHARE],
  ],
};
const draw = role => {
  const mix = MIX[role];
  let roll = Math.random() * mix.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [name, weight] of mix) {
    roll -= weight;
    if (roll <= 0) return name;
  }
  return mix[0][0];
};
const act = (me, name) => (me.role === 'stylist' ? STYLIST_ACTIONS : CLIENT_ACTIONS)[name](me);

// A user session: open the app, then a few actions with pauses.
export default function user() {
  const me = actor();
  act(me, 'open');
  think();
  for (let i = 0; i < num('APP_ACTIONS_PER_VISIT', 5); i++) {
    act(me, draw(me.role));
    think();
  }
}

// One wave of the herd: wait for the shared start, add this user's jitter, open the app and write once.
export function herd() {
  const me = actor();
  const waveAt = exec.scenario.startTime + exec.vu.iterationInScenario * num('APP_WAVE_EVERY', 20) * 1000;
  const wait = waveAt + Math.random() * num('APP_JITTER_MS', 2000) - Date.now();
  if (wait > 0) sleep(wait / 1000);
  act(me, 'open');
  act(me, me.role === 'stylist' ? 'visit' : pick(['like', 'session', 'message']));
}

// Stress: one action per iteration, so actions per second equal the step rate.
export function single() {
  const me = actor();
  act(me, draw(me.role));
}
