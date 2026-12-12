/**
 * createSessionContainer_IO reads the pairing inside the transaction, after the client's row
 * lock (the DECISION at that read). A read before the transaction let a revoke commit while the
 * request waited for a pool connection.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { createSessionContainer_IO } from './session-container-commands.operations';

const CLIENT_USER_ID = 'usr_client_00000000000001';

describe('createSessionContainer_IO — pairing read', () => {
  it('runs after the client row lock, and a missing pairing writes nothing', async () => {
    const order: string[] = [];
    const create = vi.fn();
    mockDb({
      $queryRaw: async () => {
        order.push('client row lock');
        return [{ id: CLIENT_USER_ID }];
      },
      stylistAccount: { findMany: async () => [] },
      clientStylistPair: {
        findFirst: async () => {
          order.push('pairing read');
          return null;
        },
        findMany: async () => [],
      },
      sessionContainer: { create, findFirst: async () => null },
    } as unknown as Parameters<typeof mockDb>[0]);

    const result = await createSessionContainer_IO({
      client_user_id: CLIENT_USER_ID,
      client_account_id: 'cli_test_0000000000000001',
      stylist_account_id: 'acc_stylist_0000000000001',
    });

    expect(order).toEqual(['client row lock', 'pairing read']);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('SESSION_CONTAINER_NOT_PAIRED');
    }
    expect(create).not.toHaveBeenCalled();
  });
});
