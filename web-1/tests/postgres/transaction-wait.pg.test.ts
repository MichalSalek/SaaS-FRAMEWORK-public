/**
 * Real PostgreSQL proof for MAIN_TRANSACTION_OPTIONS (database-pool.config.ts): a transaction
 * that has to wait for a pooled connection waits, like a plain query, instead of failing with
 * P2028 after Prisma's default 2 s.
 *
 * One connection in the pool, held by a transaction for 3 s. A second transaction queued behind
 * it fails on Prisma's defaults and succeeds on the application's options.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/prisma/js-client';
import { MAIN_TRANSACTION_OPTIONS } from '@app/db/database-pool.config';

const url = process.env.AUTH_HOT_PATH_DATABASE_URL;
const HOLD_SECONDS = 3;

const clients: PrismaClient[] = [];
const makeClient = (transactionOptions?: {
  maxWait: number;
  timeout: number;
}): PrismaClient => {
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = new PrismaClient({
    adapter: new PrismaPg(pool, { disposeExternalPool: true }),
    ...(transactionOptions ? { transactionOptions } : {}),
  });
  clients.push(client);
  return client;
};

/** Holds the only connection, then queues a second transaction behind it. */
const queueBehindHeldConnection = async (
  client: PrismaClient
): Promise<{ queued: PromiseSettledResult<unknown>; waitedMs: number }> => {
  let holding!: () => void;
  const isHolding = new Promise<void>(resolve => {
    holding = resolve;
  });
  const holder = client.$transaction(
    async tx => {
      await tx.$queryRaw`SELECT 1`;
      holding();
      await tx.$executeRawUnsafe(`SELECT pg_sleep(${HOLD_SECONDS})`);
    },
    { maxWait: 10_000, timeout: 10_000 }
  );
  await isHolding;
  const startedAt = Date.now();
  const [queued] = await Promise.allSettled([
    client.$transaction(async tx => tx.$queryRaw`SELECT 1 AS ok`),
  ]);
  const waitedMs = Date.now() - startedAt;
  await holder;
  return { queued, waitedMs };
};

describe.skipIf(!url)('a transaction waiting for a pooled connection', () => {
  afterAll(async () => {
    await Promise.all(clients.map(client => client.$disconnect()));
  });

  it("fails with P2028 on Prisma's default maxWait while the pool is busy", async () => {
    const { queued, waitedMs } = await queueBehindHeldConnection(makeClient());
    expect(queued.status).toBe('rejected');
    expect(
      (queued as PromiseRejectedResult).reason as { code?: string }
    ).toMatchObject({ code: 'P2028' });
    expect(waitedMs).toBeLessThan(HOLD_SECONDS * 1000);
  }, 30_000);

  it('waits and commits on the application options', async () => {
    const { queued, waitedMs } = await queueBehindHeldConnection(
      makeClient(MAIN_TRANSACTION_OPTIONS)
    );
    expect(queued.status).toBe('fulfilled');
    // It really queued behind the held connection (2 s is where the default gives up).
    expect(waitedMs).toBeGreaterThan(2_000);
  }, 30_000);
});
