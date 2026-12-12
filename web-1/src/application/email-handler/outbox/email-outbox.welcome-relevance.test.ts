import { describe, expect, it, vi } from 'vitest';
import { __setDb } from '../../../test-utils/setup';
import {
  REGISTRATION_WELCOME_RULE,
  type OutboxRow,
} from './email-outbox.policy';
import { loadOutboxRelevance } from './email-outbox.relevance';

describe('registration welcome relevance', () => {
  it('uses the user and does not require an onboarded stylist account', async () => {
    const findUser = vi.fn(async () => ({ is_active: true }));
    const findAccount = vi.fn();
    __setDb({
      user: { findUnique: findUser },
      stylistAccount: { findUnique: findAccount },
    });
    const row = {
      ruleId: REGISTRATION_WELCOME_RULE,
      userId: 'user-1',
    } as OutboxRow;
    expect(await loadOutboxRelevance(row)).toBe(true);
    expect(findUser).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { is_active: true },
    });
    expect(findAccount).not.toHaveBeenCalled();
  });

  it.each([null, { is_active: false }])(
    'suppresses missing or inactive user %s',
    async user => {
      __setDb({ user: { findUnique: vi.fn(async () => user) } });
      expect(
        await loadOutboxRelevance({
          ruleId: REGISTRATION_WELCOME_RULE,
          userId: 'user-1',
        } as OutboxRow)
      ).toBe(false);
    }
  );
});
