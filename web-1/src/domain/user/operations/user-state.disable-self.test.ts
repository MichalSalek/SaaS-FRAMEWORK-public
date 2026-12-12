/**
 * disableSelfUser_IO: the user row vanishing at the locked re-read rolls the transaction back with
 * a typed signal that is mapped to USER_NOT_FOUND (not an unmapped DATABASE_ERROR).
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { disableSelfUser_IO } from './user-state.operations';

describe('disableSelfUser_IO — locked re-read', () => {
  it('answers USER_NOT_FOUND and writes nothing when the user row is gone', async () => {
    const claim = vi.fn();
    mockDb({
      user: { findUnique: async () => null, updateMany: claim },
    });

    const result = await disableSelfUser_IO({ id: 'usr_gone' });

    expect(result).toEqual({
      success: false,
      error: { type: 'USER_NOT_FOUND', userId: 'usr_gone' },
    });
    expect(claim).not.toHaveBeenCalled();
  });
});
