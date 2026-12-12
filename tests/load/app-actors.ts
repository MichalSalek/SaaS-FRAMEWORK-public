// tests/load/app-actors.ts — fixtures, database watcher and post-run checks of the logged-in load
// test (tests/load/app.js). Run through tests/load/run-k6.sh; usage in tests/load/README.md.
//
//   tsx load/app-actors.ts seed <actors.json>      users with live sessions, pairs, gallery records
//   tsx load/app-actors.ts watch <db-activity.jsonl>   sample pg_stat_activity until <file>.stop exists
//   tsx load/app-actors.ts verify <actors.json> <out dir>   invariants after the run
//   tsx load/app-actors.ts cleanup <actors.json>   delete the users of that run (cascades)
//
// Sessions are written straight into the database (the row Better Auth's bearer plugin reads),
// like tests/utils/seeded-session.ts: a production build has no dev-login. The same guard applies:
// TEST_DATABASE_URL must be set and point at a local or CI host, so this never writes users into
// a shared database. Every user of a run carries the run marker in its e-mail (`load-<marker>-`).

import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { ROUTES_API } from '@kernel/domain/routing/routing.config';
import {
  checkCountInvariant,
  closeDb,
  dbQuery,
  dbQueryOne,
  resolveDatabaseUrl,
} from '../utils/db-client';

const DISPOSABLE_HOSTS = new Set(['127.0.0.1', 'localhost', 'postgres']);

const assertDisposableDatabase = (): void => {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error('app-actors: TEST_DATABASE_URL must be set explicitly');
  }
  const host = new URL(resolveDatabaseUrl()).hostname;
  if (!DISPOSABLE_HOSTS.has(host)) {
    throw new Error(
      `app-actors: refusing non-disposable database host "${host}"`
    );
  }
};

const intEnv = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `app-actors: ${name} must be a non-negative integer, got "${raw}"`
    );
  }
  return value;
};

type StylistActor = {
  token: string;
  userId: string;
  accountId: string;
  recordIds: string[];
  clientUserIds: string[];
  /** Her conversations (one per client), for the open-thread action. */
  pairIds: string[];
};
type ClientActor = {
  token: string;
  userId: string;
  clientAccountId: string;
  stylistAccountId: string;
  pairId: string;
  recordIds: string[];
};
export type ActorsFile = {
  marker: string;
  createdAt: string;
  /** pg_stat_database.xact_commit of the main database after seeding (see verify). */
  committedBefore: number;
  /** API paths from the kernel, so app.js never hard-codes a route. */
  routes: Record<string, string>;
  stylists: StylistActor[];
  clients: ClientActor[];
};

// The routes app.js may call. A new action in app.js adds its route here.
const ROUTE_KEYS = [
  'SESSION_GET_CURRENT',
  'GALLERY_GET_FOR_PAIRED_CLIENT',
  'FAVORITE_ADD_RECORD',
  'FAVORITE_REMOVE_RECORD',
  'FAVORITE_GET_RECORDS',
  'NOTIFICATIONS_GET_UNREAD_COUNT',
  'NOTIFICATIONS_GET_RECENT',
  'SESSION_CONTAINER_CREATE',
  'SESSION_CONTAINER_GET_MY',
  'SESSION_CONTAINER_SET_NOTE',
  'PAIRING_GET_MY_PAIRS',
  'CREATE_MANUAL_VISIT',
  'GET_CLIENT_VISITS',
  'MESSAGING_SEND',
  'MESSAGING_GET_CONVERSATIONS',
  'MESSAGING_GET_THREAD',
  'ACCOUNT_GET_PUBLIC_PROFILE',
  'ACCOUNT_INCREMENT_VIEW',
] as const satisfies ReadonlyArray<keyof typeof ROUTES_API>;

const committedTransactions = async (): Promise<number> => {
  const row = await dbQueryOne<{ n: string }>(
    `SELECT xact_commit::text AS n FROM pg_stat_database WHERE datname = current_database()`
  );
  return Number(row?.n ?? 0);
};

const id = (marker: string, kind: string, n: number): string =>
  `load_${marker}_${kind}_${n}`;

const seed = async (outFile: string): Promise<void> => {
  assertDisposableDatabase();
  const stylistCount = intEnv('APP_STYLISTS', 5);
  const clientCount = intEnv('APP_CLIENTS', 60);
  const recordsPerStylist = intEnv('APP_RECORDS_PER_STYLIST', 12);
  const sessionHours = intEnv('APP_SESSION_HOURS', 4);
  if (stylistCount < 1 || clientCount < 1 || recordsPerStylist < 1) {
    throw new Error(
      'app-actors: APP_STYLISTS, APP_CLIENTS and APP_RECORDS_PER_STYLIST must be at least 1'
    );
  }
  const marker = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  const expires = new Date(Date.now() + sessionHours * 3_600_000);

  const stylists: StylistActor[] = Array.from(
    { length: stylistCount },
    (_, n) => ({
      token: randomBytes(32).toString('hex'),
      userId: id(marker, 'su', n),
      accountId: id(marker, 'sa', n),
      recordIds: Array.from({ length: recordsPerStylist }, (_r, r) =>
        id(marker, `gr${n}`, r)
      ),
      clientUserIds: [],
      pairIds: [],
    })
  );
  // Clients are dealt round-robin, so every stylist has clientCount / stylistCount clients: with
  // APP_STYLISTS=1 the whole population writes under one StylistAccount row lock (a popular stylist).
  const clients: ClientActor[] = Array.from({ length: clientCount }, (_, n) => {
    const stylist = stylists[n % stylistCount];
    if (!stylist) {
      throw new Error('APP_STYLISTS must be at least 1');
    }
    const userId = id(marker, 'cu', n);
    stylist.clientUserIds.push(userId);
    stylist.pairIds.push(id(marker, 'csp', n));
    return {
      token: randomBytes(32).toString('hex'),
      userId,
      clientAccountId: id(marker, 'ca', n),
      stylistAccountId: stylist.accountId,
      pairId: id(marker, 'csp', n),
      recordIds: stylist.recordIds,
    };
  });

  const email = (kind: string, n: number): string =>
    `load-${marker}-${kind}${n}@example.com`;
  await dbQuery(
    `INSERT INTO "users" (id, email, email_verified, role_id, account_type, name, is_active, updated_at)
     SELECT * FROM unnest($1::text[], $2::text[]) AS t(id, email),
       LATERAL (SELECT true, 'role_stylist', 'STYLIST'::"AccountType", 'Load Stylist', true, now()) AS c`,
    [stylists.map(s => s.userId), stylists.map((_s, n) => email('s', n))]
  );
  await dbQuery(
    `INSERT INTO "StylistAccount"
       (account_id, created_by_user_id, display_name, address_city, pricing_plan, payment_status, account_status,
        cached_gallery_count)
     SELECT t.account_id, t.user_id, 'Load ' || t.account_id, 'Test City', $4::"PricingPlan", 'PAID', 'ACTIVE', $3
       FROM unnest($1::text[], $2::text[]) AS t(account_id, user_id)`,
    // A paid plan by default: the client card (visits, notes) is closed on FREE.
    [
      stylists.map(s => s.accountId),
      stylists.map(s => s.userId),
      recordsPerStylist,
      process.env.APP_STYLIST_PLAN || 'PRO',
    ]
  );
  await dbQuery(
    `INSERT INTO "users" (id, email, email_verified, role_id, account_type, name, is_active, updated_at)
     SELECT * FROM unnest($1::text[], $2::text[]) AS t(id, email),
       LATERAL (SELECT true, 'role_client', 'CLIENT'::"AccountType", 'Load Client', true, now()) AS c`,
    [clients.map(c => c.userId), clients.map((_c, n) => email('c', n))]
  );
  await dbQuery(
    `INSERT INTO "ClientAccount" (client_account_id, created_by_user_id, created_at)
     SELECT t.id, t.user_id, now() FROM unnest($1::text[], $2::text[]) AS t(id, user_id)`,
    [clients.map(c => c.clientAccountId), clients.map(c => c.userId)]
  );
  await dbQuery(
    `INSERT INTO "ClientStylistPair" (id, client_user_id, stylist_account_id, status, paired_at)
     SELECT t.id, t.client, t.stylist, 'ACTIVE', now()
       FROM unnest($1::text[], $2::text[], $3::text[]) AS t(id, client, stylist)`,
    [
      clients.map(c => c.pairId),
      clients.map(c => c.userId),
      clients.map(c => c.stylistAccountId),
    ]
  );
  const records = stylists.flatMap(s =>
    s.recordIds.map(recordId => ({ recordId, accountId: s.accountId }))
  );
  await dbQuery(
    `INSERT INTO "GalleryRecord"
       (gallery_record_id, created_by_account_id, asset_url, public_id, nail_length, is_hidden, is_pinned, created_at)
     SELECT t.id, t.account,
            'https://res.cloudinary.com/nf-load/image/upload/v1/nf-load/' || t.id || '.jpg',
            'nf-load/' || t.id, 'MEDIUM', false, false, now()
       FROM unnest($1::text[], $2::text[]) AS t(id, account)`,
    [records.map(r => r.recordId), records.map(r => r.accountId)]
  );
  // A history in every conversation, longer than one window of the thread endpoint (50), so the
  // open-thread action has an older window to load. Ids carry the marker: verify leaves them out
  // of "acknowledged = stored".
  const threadMessages = intEnv('APP_THREAD_MESSAGES', 70);
  if (threadMessages > 0) {
    await dbQuery(
      `INSERT INTO "StylistClientMessage" (id, pair_id, sender_type, content, created_at, activity_at)
       SELECT 'load_' || $2 || '_m_' || p.n || '_' || g.i, p.pair_id,
              (CASE WHEN g.i % 2 = 0 THEN 'CLIENT' ELSE 'STYLIST' END)::"StylistClientMessageSender",
              'history ' || g.i,
              now() - make_interval(mins => $3::int - g.i), now() - make_interval(mins => $3::int - g.i)
         FROM unnest($1::text[]) WITH ORDINALITY AS p(pair_id, n),
              generate_series(1, $3::int) AS g(i)`,
      [clients.map(c => c.pairId), marker, threadMessages]
    );
  }
  const actors = [...stylists, ...clients];
  await dbQuery(
    `INSERT INTO "Session" (id, session_token, user_id, expires, user_agent, updated_at)
     SELECT 'load_' || $4 || '_s_' || t.n, t.token, t.user_id, $3, 'nf-load-test', now()
       FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS t(token, user_id, n)`,
    [actors.map(a => a.token), actors.map(a => a.userId), expires, marker]
  );

  const routes = Object.fromEntries(
    ROUTE_KEYS.map(key => [key, ROUTES_API[key]])
  );
  const file: ActorsFile = {
    marker,
    createdAt: new Date().toISOString(),
    committedBefore: await committedTransactions(),
    routes,
    stylists,
    clients,
  };
  writeFileSync(outFile, JSON.stringify(file), { mode: 0o600 });
  console.log(
    `app-actors: marker ${marker}: ${stylistCount} stylists, ${clientCount} clients, ` +
      `${records.length} gallery records, sessions valid ${sessionHours} h`
  );
};

const readActors = (file: string): ActorsFile =>
  JSON.parse(readFileSync(file, 'utf8')) as ActorsFile;

// One sample of what the backend's connections are doing. `waiting` counts backends blocked on a
// heavyweight lock (a row lock held by another transaction shows up as wait_event_type = 'Lock').
const watch = async (outFile: string): Promise<void> => {
  assertDisposableDatabase();
  const intervalMs = intEnv('APP_WATCH_INTERVAL_MS', 500);
  // Stops on SIGTERM or when `<out file>.stop` appears: the runner starts this through npx, whose
  // wrapper processes do not always pass a signal on.
  const stopFile = `${outFile}.stop`;
  let stop = false;
  process.on('SIGTERM', () => {
    stop = true;
  });
  process.on('SIGINT', () => {
    stop = true;
  });
  while (!stop && !existsSync(stopFile)) {
    const row = await dbQueryOne<Record<string, string>>(
      `SELECT count(*) FILTER (WHERE state = 'active')::text AS active,
              count(*) FILTER (WHERE state = 'idle in transaction')::text AS idle_in_tx,
              count(*) FILTER (WHERE state = 'idle')::text AS idle,
              count(*) FILTER (WHERE wait_event_type = 'Lock')::text AS waiting,
              COALESCE(max(EXTRACT(EPOCH FROM (now() - xact_start)) * 1000)
                FILTER (WHERE xact_start IS NOT NULL), 0)::int::text AS oldest_tx_ms
         FROM pg_stat_activity
        WHERE application_name = 'nailfolio-api' AND pid <> pg_backend_pid()`
    );
    appendFileSync(outFile, `${JSON.stringify({ t: Date.now(), ...row })}\n`);
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  await closeDb();
};

type Finding = { check: string; ok: boolean; detail: string };

const k6Counter = (summary: unknown, name: string): number => {
  const metrics =
    (summary as { metrics?: Record<string, { count?: number }> }).metrics ?? {};
  return metrics[name]?.count ?? 0;
};

// Error signatures of the backend log worth a number in the report. A new signature is one line.
const LOG_SIGNATURES: Array<[string, RegExp]> = [
  ['unhandled errors', /Unhandled error in /],
  [
    'transaction start timeout (P2028)',
    /P2028|Unable to start a transaction in the given time/,
  ],
  ['transaction expired', /Transaction already closed|expired transaction/i],
  ['pool connect timeout', /timeout exceeded when trying to connect/],
  ['deadlock (40P01)', /40P01|deadlock detected/],
  ['serialization conflict (40001)', /40001|TransactionWriteConflict/],
  ['statement timeout', /canceling statement due to statement timeout/],
  ['unhandled rejection', /unhandledRejection|UnhandledPromiseRejection/],
];

const verify = async (actorsFile: string, outDir: string): Promise<void> => {
  assertDisposableDatabase();
  const actors = readActors(actorsFile);
  const findings: Finding[] = [];
  const add = (check: string, ok: boolean, detail: string): void => {
    findings.push({ check, ok, detail });
  };

  // 1. Denormalized counters equal their source rows for every stylist of the run.
  const drift: string[] = [];
  for (const stylist of actors.stylists) {
    for (const violation of await checkCountInvariant(stylist.accountId)) {
      drift.push(
        `${stylist.accountId} ${violation.counter}: cached ${violation.cached}, live ${violation.live}`
      );
    }
  }
  add(
    'cached counters equal live counts',
    drift.length === 0,
    drift.slice(0, 5).join('; ') || 'all equal'
  );

  // 2. At most one open session per (client, stylist) pair.
  const duplicates = await dbQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM (
       SELECT 1 FROM "SessionContainer"
        WHERE client_account_id = ANY($1::text[]) AND closed_at IS NULL AND stylist_account_id IS NOT NULL
        GROUP BY client_account_id, stylist_account_id HAVING count(*) > 1) d`,
    [actors.clients.map(c => c.clientAccountId)]
  );
  const duplicatePairs = Number(duplicates[0]?.n ?? 0);
  add(
    'one open session per pair',
    duplicatePairs === 0,
    `${duplicatePairs} pairs with more than one open session`
  );

  // 3. Acknowledged writes equal persisted rows (a lost write or a duplicate shows as a difference).
  // k6 summaries: one file for a single run, one per step for the stress profile.
  const stepsDir = `${outDir}/steps`;
  const summaryFiles = [
    `${outDir}/k6-summary.json`,
    ...(existsSync(stepsDir)
      ? readdirSync(stepsDir)
          .filter(f => /^step-\d+\.json$/.test(f))
          .map(f => `${stepsDir}/${f}`)
      : []),
  ].filter(file => existsSync(file));
  if (summaryFiles.length > 0) {
    const summaries: unknown[] = summaryFiles.map(file =>
      JSON.parse(readFileSync(file, 'utf8'))
    );
    const acked = (name: string): number =>
      summaries.reduce<number>((sum, s) => sum + k6Counter(s, name), 0);
    const visits = await dbQueryOne<{ n: string }>(
      `SELECT count(*)::text AS n FROM "VisitRecord" WHERE stylist_account_id = ANY($1::text[])`,
      [actors.stylists.map(s => s.accountId)]
    );
    add(
      'visits: acknowledged = stored',
      Number(visits?.n ?? -1) === acked('acked_visit_created'),
      `acknowledged ${acked('acked_visit_created')}, stored ${visits?.n ?? '?'}`
    );
    const messages = await dbQueryOne<{ n: string }>(
      `SELECT count(*)::text AS n FROM "StylistClientMessage"
        WHERE pair_id = ANY($1::text[]) AND kind = 'TEXT' AND id NOT LIKE $2`,
      [actors.clients.map(c => c.pairId), `load\\_${actors.marker}\\_m\\_%`]
    );
    add(
      'messages: acknowledged = stored',
      Number(messages?.n ?? -1) === acked('acked_message_sent'),
      `acknowledged ${acked('acked_message_sent')}, stored ${messages?.n ?? '?'}`
    );
    // Every anonymous profile view comes from its own address, so each acknowledged one is counted.
    const views = await dbQueryOne<{ n: string }>(
      `SELECT coalesce(sum(view_count), 0)::text AS n FROM "StylistAccount" WHERE account_id = ANY($1::text[])`,
      [actors.stylists.map(s => s.accountId)]
    );
    add(
      'profile views: acknowledged = counted',
      Number(views?.n ?? -1) === acked('acked_profile_view'),
      `acknowledged ${acked('acked_profile_view')}, counted ${views?.n ?? '?'}`
    );
    // Committed transactions per request: every statement outside an explicit transaction is one,
    // so this is roughly "database round trips per API request" (the watcher adds two per second).
    const requests = summaries.reduce<number>(
      (sum, s) =>
        sum +
        ((s as { metrics?: { http_reqs?: { count?: number } } }).metrics
          ?.http_reqs?.count ?? 0),
      0
    );
    const committed = (await committedTransactions()) - actors.committedBefore;
    add(
      'database work (informational)',
      true,
      `${requests} requests, ${committed} committed transactions, ${(committed / Math.max(1, requests)).toFixed(1)} per request`
    );
    const latency =
      summaries.length === 1
        ? Object.entries(
            (
              summaries[0] as {
                metrics: Record<string, Record<string, number>>;
              }
            ).metrics
          )
            .filter(([name]) => name.startsWith('http_req_duration{page:'))
            .map(([name, m]) => ({
              page: name.slice('http_req_duration{page:'.length, -1),
              p95: m['p(95)'] ?? 0,
            }))
            .sort((a, b) => b.p95 - a.p95)
        : [];
    if (latency.length > 0) {
      add(
        'p95 by action, ms (informational)',
        true,
        latency.map(l => `${l.page} ${Math.round(l.p95)}`).join(', ')
      );
    }
    add(
      'no 5xx answers',
      acked('server_errors') === 0,
      `${acked('server_errors')} responses with status 500 or above`
    );
    add(
      'no unexpected 4xx answers',
      acked('unexpected_status') === 0,
      `${acked('unexpected_status')} responses outside 2xx and 429`
    );
  } else {
    add('k6 summary present', false, `no k6 summary in ${outDir}`);
  }

  // 4. Database connections during the run (written by `watch`).
  const activityFile = `${outDir}/db-activity.jsonl`;
  if (existsSync(activityFile)) {
    const samples = readFileSync(activityFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line) as Record<string, string>);
    const max = (key: string): number =>
      Math.max(0, ...samples.map(s => Number(s[key] ?? 0)));
    add(
      'database connections (informational)',
      true,
      `${samples.length} samples: max active ${max('active')}, max idle in transaction ${max('idle_in_tx')}, ` +
        `max waiting on a lock ${max('waiting')}, longest transaction ${max('oldest_tx_ms')} ms`
    );
  }

  // 5. Backend log signatures since the run started (CI_BACKEND_LOG of the disposable stack).
  const logFile = process.env.CI_BACKEND_LOG ?? '';
  if (logFile !== '' && existsSync(logFile)) {
    const offset = intEnv('APP_BACKEND_LOG_OFFSET', 0);
    const text = readFileSync(logFile, 'utf8').slice(offset);
    const lines = text.split('\n');
    for (const [label, pattern] of LOG_SIGNATURES) {
      const hits = lines.filter(line => pattern.test(line));
      add(
        `backend log: ${label}`,
        hits.length === 0,
        hits.length === 0
          ? 'none'
          : `${hits.length} lines, first: ${(hits[0] ?? '').slice(0, 240)}`
      );
    }
  }

  const failed = findings.filter(f => !f.ok);
  const table = [
    `## Kontrole po teście (marker ${actors.marker})`,
    '',
    '| Kontrola | Wynik | Szczegóły |',
    '|---|---|---|',
    ...findings.map(
      f =>
        `| ${f.check} | ${f.ok ? 'OK' : 'BŁĄD'} | ${f.detail.replace(/\|/g, '/')} |`
    ),
    '',
  ].join('\n');
  writeFileSync(
    `${outDir}/verify.json`,
    JSON.stringify({ marker: actors.marker, findings }, null, 2)
  );
  writeFileSync(`${outDir}/verify.md`, table);
  console.log(table);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
};

const cleanup = async (actorsFile: string): Promise<void> => {
  assertDisposableDatabase();
  const { marker } = readActors(actorsFile);
  if (!/^[a-z0-9]{6,}$/.test(marker)) {
    throw new Error(`app-actors: unexpected marker "${marker}"`);
  }
  const removed = await dbQuery(
    `DELETE FROM "users" WHERE email LIKE $1 RETURNING id`,
    [`load-${marker}-%@example.com`]
  );
  console.log(
    `app-actors: removed ${removed.length} users of marker ${marker}`
  );
};

const main = async (): Promise<void> => {
  const [command, first, second] = process.argv.slice(2);
  if (command === 'seed' && first) {
    await seed(first);
  } else if (command === 'watch' && first) {
    await watch(first);
    return;
  } else if (command === 'verify' && first && second) {
    await verify(first, second);
  } else if (command === 'cleanup' && first) {
    await cleanup(first);
  } else {
    throw new Error(
      'usage: app-actors.ts seed <actors.json> | watch <out.jsonl> | verify <actors.json> <out dir> | cleanup <actors.json>'
    );
  }
  await closeDb();
};

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
