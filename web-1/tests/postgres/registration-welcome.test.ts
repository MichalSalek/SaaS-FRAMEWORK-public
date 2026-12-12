/** Host-run only: real adapter, isolated Postgres schema, no HTTP or provider calls. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type * as OutboxWrites from '../../src/application/email-handler/outbox/email-outbox.writes';
import { createOutboxHarness, OUTBOX_TEST_URL } from './email-outbox.harness';
import { USER_ADDITIONAL_FIELDS } from '../../src/application/auth/better-auth/user-fields.config';

const holder = vi.hoisted(() => ({
  client: null as PrismaClient | null,
  failIntent: false,
}));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!holder.client) {
        throw new Error('Test database unavailable');
      }
      return holder.client;
    },
  },
}));
vi.mock(
  '@app/email-handler/outbox/email-outbox.writes',
  async importOriginal => {
    const actual = await importOriginal<typeof OutboxWrites>();
    return {
      ...actual,
      enqueueEmailOutboxTx: async (
        ...args: Parameters<typeof actual.enqueueEmailOutboxTx>
      ) => {
        if (holder.failIntent) {
          throw new Error('injected local outbox failure');
        }
        return actual.enqueueEmailOutboxTx(...args);
      },
    };
  }
);
import { registrationWelcomeAdapter } from '../../src/application/auth/better-auth/registration-welcome.adapter';
import { loadOutboxRelevance } from '../../src/application/email-handler/outbox/email-outbox.relevance';
import { enqueueEmailOutboxTx } from '../../src/application/email-handler/outbox/email-outbox.writes';

const h = createOutboxHarness(OUTBOX_TEST_URL);
describe.skipIf(!OUTBOX_TEST_URL)('registration welcome transaction', () => {
  beforeAll(async () => {
    holder.client = await h.setUp([]);
  }, 60_000);
  afterAll(async () => {
    holder.client = null;
    await h.tearDown();
  });

  it('commits a user and one user-keyed welcome before onboarding and deduplicates its intent', async () => {
    const adapter = registrationWelcomeAdapter({
      user: { additionalFields: USER_ADDITIONAL_FIELDS },
    });
    const id = 'owned-welcome-user';
    await adapter.create({
      model: 'user',
      forceAllowId: true,
      data: {
        id,
        email: 'owned-welcome@example.test',
        emailVerified: true,
        name: 'Owned user',
        role_id: 'role',
        account_type: 'CLIENT',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const row = await h.db().emailLifecycleMessage.findFirstOrThrow({
      where: { userId: id, ruleId: 'registration-welcome' },
    });
    expect(row).toMatchObject({
      accountId: `registration-user:${id}`,
      templateId: 'welcome',
      status: 'reserved',
      outbox: true,
    });
    expect(
      await h.db().stylistAccount.count({ where: { created_by_user_id: id } })
    ).toBe(0);
    expect(await loadOutboxRelevance(row)).toBe(true);
    const duplicate = await h.db().$transaction(tx =>
      enqueueEmailOutboxTx(tx, {
        userId: id,
        accountId: `registration-user:${id}`,
        ruleId: 'registration-welcome',
        templateId: 'welcome',
        occurrence: 'registration',
        subjectKey: 'email.welcome.subject',
        infoEvent: 'EMAIL_WELCOME_SENT',
        vars: {},
      })
    );
    expect(duplicate).toBeNull();
    expect(
      await h.db().emailLifecycleMessage.count({
        where: { userId: id, ruleId: 'registration-welcome' },
      })
    ).toBe(1);
  });

  it('rolls the new user back if the welcome intent cannot be inserted', async () => {
    const adapter = registrationWelcomeAdapter({
      user: { additionalFields: USER_ADDITIONAL_FIELDS },
    });
    holder.failIntent = true;
    try {
      await expect(
        adapter.create({
          model: 'user',
          forceAllowId: true,
          data: {
            id: 'owned-rollback-user',
            email: 'owned-rollback@example.test',
            emailVerified: true,
            name: 'Owned user',
            role_id: 'role',
            account_type: 'CLIENT',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        })
      ).rejects.toThrow('injected local outbox failure');
    } finally {
      holder.failIntent = false;
    }
    expect(
      await h.db().user.findUnique({ where: { id: 'owned-rollback-user' } })
    ).toBeNull();
    expect(
      await h.db().emailLifecycleMessage.count({
        where: { userId: 'owned-rollback-user' },
      })
    ).toBe(0);
  });

  it('two parallel registrations of one address: one user, one welcome, the loser gets a coded error', async () => {
    const adapter = registrationWelcomeAdapter({
      user: { additionalFields: USER_ADDITIONAL_FIELDS },
    });
    const email = 'owned-twin@example.test';
    const register = (id: string) =>
      adapter.create({
        model: 'user',
        forceAllowId: true,
        data: {
          id,
          email,
          emailVerified: true,
          name: 'Twin',
          role_id: 'role',
          account_type: 'CLIENT',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    const settled = await Promise.allSettled([
      register('owned-twin-a'),
      register('owned-twin-b'),
    ]);
    const lost = settled.filter(
      (entry): entry is PromiseRejectedResult => entry.status === 'rejected'
    );
    expect(lost).toHaveLength(1);
    // Coded, so the magic-link verify redirects to the login page instead of answering 500.
    expect(lost[0]?.reason).toMatchObject({
      name: 'APIError',
      body: { code: 'USER_ALREADY_EXISTS' },
    });
    expect(await h.db().user.count({ where: { email } })).toBe(1);
    expect(
      await h.db().emailLifecycleMessage.count({
        where: { ruleId: 'registration-welcome', user: { email } },
      })
    ).toBe(1);
  });
});
