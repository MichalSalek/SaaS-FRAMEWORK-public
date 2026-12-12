/**
 * sendMessage_IO on real PostgreSQL: the guarantees of its two row locks (the DECISION in
 * messaging-write.operations.ts). Parallel sends in different conversations do not abort each
 * other; one person's parallel sends are counted one after another.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type { AuthDb, Counted } from './auth-db.fixture';
import {
  sessionActivityFixture,
  createSessionActivityDb,
} from './session-activity.fixture';

const holder = vi.hoisted(() => ({ client: null as PrismaClient | null }));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!holder.client) {
        throw new Error('No test DB');
      }
      return holder.client;
    },
  },
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));
import { sendMessage_IO } from '@domain/messaging/operations/messaging-write.operations';

const url = process.env.SESSION_ACTIVITY_TEST_DATABASE_URL;

describe.skipIf(!url)('message send on real PostgreSQL', () => {
  let db: AuthDb;
  let counted: Counted;
  const fixture = () => sessionActivityFixture(db);
  const textMessages = (pairId: string) =>
    db.seeder.stylistClientMessage.findMany({
      where: { pair_id: pairId, kind: 'TEXT' },
      orderBy: { created_at: 'asc' },
    });

  beforeAll(async () => {
    db = await createSessionActivityDb(url ?? '');
    counted = db.makeClient();
    holder.client = counted.client;
  }, 120_000);
  afterAll(async () => {
    holder.client = null;
    await db?.drop();
  });

  it('parallel sends in different conversations all store, none is rolled back', async () => {
    const people = [];
    for (let i = 0; i < 8; i += 1) {
      people.push(await fixture());
    }
    counted.count.texts.length = 0;

    const results = await Promise.all(
      people.map((a, i) =>
        sendMessage_IO({
          currentUser: a.client,
          pairId: a.pairId,
          content: `Cześć ${i}`,
        })
      )
    );

    expect(results.map(result => result.success)).toEqual(
      people.map(() => true)
    );
    for (const a of people) {
      expect(await textMessages(a.pairId)).toHaveLength(1);
    }
    // One transaction per send: no conflict, so no second attempt.
    const texts = counted.count.texts.map(text => text.trim().toUpperCase());
    expect(texts.filter(text => text.startsWith('ROLLBACK'))).toHaveLength(0);
    expect(texts.filter(text => text.startsWith('BEGIN'))).toHaveLength(8);
    expect(texts.some(text => text.includes('SERIALIZABLE'))).toBe(false);
  });

  it("one person's parallel sends in different conversations: the hourly cap is exact", async () => {
    // One client paired with four stylists. Her four sends go to four conversations, so only
    // the lock on HER users row puts them in a line.
    const a = await fixture();
    const pairIds = [a.pairId];
    for (let i = 0; i < 3; i += 1) {
      const other = await fixture();
      const pair = await db.seeder.clientStylistPair.create({
        data: {
          client_user_id: a.clientUserId,
          stylist_account_id: other.stylistAccountId,
          status: 'ACTIVE',
        },
      });
      pairIds.push(pair.id);
    }
    // 59 of the 60 messages an hour are used: exactly one more fits.
    await db.seeder.stylistClientMessage.createMany({
      data: Array.from({ length: 59 }, (_, i) => ({
        pair_id: a.pairId,
        sender_type: 'CLIENT' as const,
        content: `wcześniej ${i}`,
        created_at: new Date(Date.now() - 600_000 + i),
        activity_at: new Date(Date.now() - 600_000 + i),
      })),
    });

    const results = await Promise.all(
      pairIds.map((pairId, i) =>
        sendMessage_IO({
          currentUser: a.client,
          pairId,
          content: `równolegle ${i}`,
        })
      )
    );

    expect(results.filter(result => result.success)).toHaveLength(1);
    expect(
      results
        .filter(result => !result.success)
        .map(result => (result.success ? '' : result.error.type))
    ).toEqual([
      'MESSAGING_RATE_LIMITED',
      'MESSAGING_RATE_LIMITED',
      'MESSAGING_RATE_LIMITED',
    ]);
    expect(
      await db.seeder.stylistClientMessage.count({
        where: { pair_id: { in: pairIds }, kind: 'TEXT' },
      })
    ).toBe(60);
  });

  it('a repeat sent in parallel is one message', async () => {
    const a = await fixture();
    const send = () =>
      sendMessage_IO({
        currentUser: a.client,
        pairId: a.pairId,
        content: 'To samo dwa razy',
      });

    const [first, second] = await Promise.all([send(), send()]);

    expect(first.success && second.success).toBe(true);
    if (first.success && second.success) {
      expect(second.data.message.id).toBe(first.data.message.id);
    }
    expect(await textMessages(a.pairId)).toHaveLength(1);
  });

  it('both sides writing at once get distinct, increasing times', async () => {
    const a = await fixture();

    const results = await Promise.all([
      sendMessage_IO({
        currentUser: a.client,
        pairId: a.pairId,
        content: 'od klientki',
      }),
      sendMessage_IO({
        currentUser: a.stylist,
        pairId: a.pairId,
        content: 'od stylistki',
      }),
    ]);

    expect(results.every(result => result.success)).toBe(true);
    const stored = await textMessages(a.pairId);
    expect(stored).toHaveLength(2);
    const [older, newer] = stored;
    expect(newer?.created_at.getTime()).toBeGreaterThan(
      older?.created_at.getTime() ?? Infinity
    );
    const pair = await db.seeder.clientStylistPair.findUniqueOrThrow({
      where: { id: a.pairId },
    });
    expect(pair.last_message_at?.getTime()).toBe(newer?.created_at.getTime());
  });

  it('a send that races a revoke waits for it and is refused', async () => {
    const a = await fixture();
    let revoked!: () => void;
    let commit!: () => void;
    const revokeWritten = new Promise<void>(resolve => {
      revoked = resolve;
    });
    const mayCommit = new Promise<void>(resolve => {
      commit = resolve;
    });
    // The revoke has written the pair row but not committed yet.
    const revoke = db.seeder.$transaction(
      async tx => {
        await tx.clientStylistPair.update({
          where: { id: a.pairId },
          data: {
            status: 'REVOKED',
            revoked_at: new Date(),
            revoked_by: 'STYLIST',
          },
        });
        revoked();
        await mayCommit;
      },
      { timeout: 20_000 }
    );
    await revokeWritten;

    const send = sendMessage_IO({
      currentUser: a.client,
      pairId: a.pairId,
      content: 'w trakcie odwołania',
    });
    await new Promise(resolve => setTimeout(resolve, 300));
    commit();
    await revoke;
    const result = await send;

    // The send read the pair AFTER the conversation lock, so it saw the committed revoke.
    expect(result.success).toBe(false);
    expect(await textMessages(a.pairId)).toHaveLength(0);
  });
});
