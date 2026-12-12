/**
 * moveExpiredUserToArchive_IO — an account reactivated after the batch SELECT is skipped BEFORE the
 * Stripe cancel (a call no rollback undoes), not only at the guarded delete.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { makeUser } from '../../../test-utils/fixtures';

const cancel = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@app/stripe/customer.operations', () => ({
  cancelStripeSubscriptionIfExists: cancel,
}));

import { moveExpiredUserToArchive_IO } from './user-soft-delete.operations';

const USER_ID = 'usr_test_0000000000000001';

describe('moveExpiredUserToArchive_IO — reactivated account', () => {
  beforeEach(() => {
    cancel.mockClear();
  });

  it('skips an account that is no longer recoverable: no Stripe cancel, no archive write', async () => {
    const upsert = vi.fn();
    mockDb({
      user: {
        findUnique: vi.fn(async () =>
          makeUser({
            id: USER_ID,
            is_active: true,
            deleted_at: null,
            recovery_available: false,
          })
        ),
      },
      deletedUser: { upsert },
    });

    const result = await moveExpiredUserToArchive_IO({ id: USER_ID });

    expect(result).toEqual({ success: true, data: { moved: false } });
    expect(cancel).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('still cancels the subscription of an expired, recoverable account', async () => {
    mockDb({
      user: {
        findUnique: vi.fn(async () =>
          makeUser({
            id: USER_ID,
            is_active: false,
            deleted_at: new Date('2026-01-01T00:00:00.000Z'),
            recovery_available: true,
          })
        ),
      },
      deletedUser: { upsert: vi.fn(async () => ({})) },
    });

    await moveExpiredUserToArchive_IO({ id: USER_ID });

    expect(cancel).toHaveBeenCalledWith(USER_ID);
  });
});
