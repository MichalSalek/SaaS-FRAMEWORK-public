import type { PoolConfig } from 'pg';

// DECISION: `connectionTimeoutMillis` is set for NEON SCALE-TO-ZERO, not network time. When compute
// is asleep the first connection must wait for the instance to wake; at the former 10 s production
// returned `Connection terminated due to connection timeout` on cold starts (public `track-crawler`
// returned 500 instead of waiting). The larger budget fits a wake-up with margin and does NOT
// lengthen queries: `statement_timeout` / `query_timeout` bound them independently.
//
// `keepAlive` keeps TCP alive so intermediaries (Render -> Neon proxy) do not drop idle pooled
// connections (`Connection terminated unexpectedly`).
const NEON_COLD_START_CONNECT_BUDGET_MS = 20_000;
const APP_LOGS_COLD_START_CONNECT_BUDGET_MS = 15_000;

const KEEP_ALIVE = Object.freeze({
  keepAlive: true,
  keepAliveInitialDelayMillis: 5_000,
});

// DECISION: `max` is 10, measured, not guessed. One statement costs a round trip to the database
// (about 12 ms on production: backend in Frankfurt, Neon in London) and a logged-in request makes
// about 8 of them one after another, so throughput is capped by connections x round trip, not by
// CPU. On the load stack with that latency (tests/load, `app-stress`, NF_DB_LATENCY_MS=6) a pool
// of 5 held 33 requests/s and collapsed at 35; 10 holds 67 with no write conflicts. 20 held 128
// but produced the first 409 conflicts on hot rows, so it is not taken without a need.
// Ceiling: Neon gives 112 connections at the smallest compute (7 reserved) and two backend
// instances overlap during a deploy, so 2 x (10 + the app-logs pool) stays far below it.
// Raising it again: re-run the measurement first (tests/load/README.md).
// Test: web-1/src/application/db/database-pool.config.test.ts
export const MAIN_DATABASE_POOL_TUNING = Object.freeze({
  max: 10,
  min: 0,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: NEON_COLD_START_CONNECT_BUDGET_MS,
  statement_timeout: 30_000,
  query_timeout: 35_000,
  idle_in_transaction_session_timeout: 30_000,
  application_name: 'nailfolio-api',
  ...KEEP_ALIVE,
} satisfies Omit<PoolConfig, 'connectionString'>);

// DECISION: a transaction waits for a pooled connection as long as a plain query does. Prisma's
// default `maxWait` is 2 s, so while the pool was busy or the database was waking up, plain reads
// waited (up to the connect budget above) and every `$transaction` in the same queue failed with
// P2028, an HTTP 500 for a write that only needed to wait. `timeout` (how long the transaction
// may run once it has its connection) stays at Prisma's 5 s; a call that needs more passes its own
// (`withWriteTx({ timeoutMs })`, PRISMA_TX for the Stripe webhook).
// Test: web-1/src/application/db/database-pool.config.test.ts (the two budgets are equal).
export const MAIN_TRANSACTION_OPTIONS = Object.freeze({
  maxWait: NEON_COLD_START_CONNECT_BUDGET_MS,
  timeout: 5_000,
});

export const APP_LOGS_DATABASE_POOL_TUNING = Object.freeze({
  max: 2,
  min: 0,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: APP_LOGS_COLD_START_CONNECT_BUDGET_MS,
  statement_timeout: 15_000,
  query_timeout: 20_000,
  idle_in_transaction_session_timeout: 15_000,
  application_name: 'nailfolio-app-logs',
  ...KEEP_ALIVE,
} satisfies Omit<PoolConfig, 'connectionString'>);
