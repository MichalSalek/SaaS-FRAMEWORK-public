import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  baseCreate: vi.fn(),
  txCreate: vi.fn(),
  enqueue: vi.fn(),
  transaction: vi.fn(),
  tx: {},
}));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: { $transaction: fake.transaction } },
}));
vi.mock('better-auth/adapters/prisma', () => ({
  prismaAdapter: (client: unknown) => () => ({
    create: client === fake.tx ? fake.txCreate : fake.baseCreate,
  }),
}));
vi.mock('@app/email-handler/outbox/email-outbox.writes', () => ({
  enqueueEmailOutboxTx: fake.enqueue,
}));

import { registrationWelcomeAdapter } from './registration-welcome.adapter';
import type { BetterAuthOptions } from 'better-auth';

describe('registration welcome adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fake.txCreate.mockResolvedValue({ id: 'u1', email: 'owner@example.test' });
    fake.enqueue.mockResolvedValue('m1');
    fake.transaction.mockImplementation(async callback => callback(fake.tx));
  });

  it('writes the user and its unique welcome intent in the same transaction', async () => {
    const adapter = registrationWelcomeAdapter({} as BetterAuthOptions);
    const args = { model: 'user', data: { email: 'owner@example.test' } };
    await expect(adapter.create(args)).resolves.toEqual({
      id: 'u1',
      email: 'owner@example.test',
    });
    expect(fake.txCreate).toHaveBeenCalledWith(args);
    expect(fake.enqueue).toHaveBeenCalledWith(
      fake.tx,
      expect.objectContaining({
        userId: 'u1',
        accountId: 'registration-user:u1',
        ruleId: 'registration-welcome',
        occurrence: 'registration',
        templateId: 'welcome',
        infoEvent: 'EMAIL_WELCOME_SENT',
      })
    );
  });

  it('propagates an intent write failure through the user transaction', async () => {
    fake.enqueue.mockRejectedValue(new Error('outbox unavailable'));
    const adapter = registrationWelcomeAdapter({} as BetterAuthOptions);
    await expect(adapter.create({ model: 'user', data: {} })).rejects.toThrow(
      'outbox unavailable'
    );
    expect(fake.transaction).toHaveBeenCalledOnce();
  });

  it('retains the wrapper in Better Auth transaction callbacks and delegates other models', async () => {
    fake.baseCreate.mockResolvedValue({ id: 'session' });
    const adapter = registrationWelcomeAdapter({} as BetterAuthOptions);
    await adapter.transaction(async tx => {
      await tx.create({ model: 'user', data: {} });
      await tx.create({ model: 'session', data: {} });
    });
    expect(fake.enqueue).toHaveBeenCalledOnce();
    expect(fake.baseCreate).toHaveBeenCalledWith({
      model: 'session',
      data: {},
    });
  });
});
