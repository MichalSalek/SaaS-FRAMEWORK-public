/**
 * Durability of a stylist removing a client (`revoked_by`).
 *
 * A separate suite because pair-request.operations.test.ts reached the max-lines
 * limit. The cases are one topic: who cut the relation decides whether the client
 * can raise it again with another request.
 */

import { describe, it, expect, vi } from 'vitest';
import { createPairRequest_IO } from './pair-request.operations';
import {
  mockCreateScenario,
  CLIENT_USER_ID,
  STYLIST_ACCOUNT_ID,
  PAIR_ID,
} from './pair-request.test-fixtures';
import { mockDb } from '../../../test-utils/mockApiHandler';

vi.mock('@app/pricing/plan-config.cache', () => ({
  getPlanConfig: vi.fn(async () => ({ max_paired_clients: 2 })),
}));

describe('createPairRequest_IO — kto zerwał relację, ten decyduje o powrocie', () => {
  it('zerwanie PRZEZ STYLISTKĘ jest nieodwracalne — ponowna prośba nie podnosi pary, tylko maskowany NOT_FOUND', async () => {
    // The regression this pins: every REVOKED row returned to PENDING, and PENDING
    // opens the messenger, so a removed client regained the right to write to the
    // stylist's inbox with one POST. The way back is only scanning the stylist's
    // code (her consent), never a one-sided request.
    const { create, updateMany } = mockCreateScenario({
      existingPair: { id: PAIR_ID, status: 'REVOKED', revoked_by: 'STYLIST' },
    });

    const result = await createPairRequest_IO({
      client_user_id: CLIENT_USER_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      // The same error as a missing or inactive stylist. The client cannot tell
      // whether she was removed or the account vanished (anti-oracle).
      expect(result.error.type).toBe('PAIR_REQUEST_STYLIST_NOT_FOUND');
    }
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('zerwanie PRZEZ KLIENTKĘ zostaje odwracalne — własna rezygnacja nie zamyka drogi powrotu', async () => {
    const { updateMany } = mockCreateScenario({
      existingPair: { id: PAIR_ID, status: 'REVOKED', revoked_by: 'CLIENT' },
    });

    const result = await createPairRequest_IO({
      client_user_id: CLIENT_USER_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    expect(result.success).toBe(true);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('wiersz sprzed kolumny revoked_by (NULL) zachowuje się jak zerwanie po stronie klientki', async () => {
    // Relations whose cutter is unknown are not blocked after the fact.
    const { updateMany } = mockCreateScenario({
      existingPair: { id: PAIR_ID, status: 'REVOKED', revoked_by: null },
    });

    const result = await createPairRequest_IO({
      client_user_id: CLIENT_USER_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    expect(result.success).toBe(true);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('zerwanie przez stylistkę, które zaszło między odczytem a zapisem, nie zostaje cofnięte', async () => {
    // The row the request read: REVOKED by the client. Before the write the client opens a
    // contact and the stylist ends it, so the row is REVOKED again, now by the stylist. The
    // fake applies the WHERE to the row as it is at write time, like the database does.
    const rowAtWrite = {
      id: PAIR_ID,
      status: 'REVOKED',
      revoked_by: 'STYLIST',
    };
    const written: Array<Record<string, unknown>> = [];
    let reads = 0;
    mockDb({
      stylistAccount: {
        findUnique: vi.fn(async () => ({
          display_name: 'Ola Nails',
          created_by_user_id: 'usr_owner_000000000000001',
          account_status: 'ACTIVE',
          created_by_user: {
            email: 'ola@example.com',
            name: 'Ola',
            is_active: true,
          },
        })),
      },
      clientStylistPair: {
        findUnique: vi.fn(async () => {
          reads += 1;
          return reads === 1
            ? {
                id: PAIR_ID,
                status: 'REVOKED',
                revoked_by: 'CLIENT',
                paired_at: new Date('2020-01-01T00:00:00.000Z'),
              }
            : { status: rowAtWrite.status };
        }),
        updateMany: vi.fn(
          async (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) => {
            const matches = Object.entries(args.where).every(
              ([key, value]) =>
                (rowAtWrite as Record<string, unknown>)[key] === value
            );
            if (matches) {
              written.push(args.data);
            }
            return { count: matches ? 1 : 0 };
          }
        ),
      },
    });

    const result = await createPairRequest_IO({
      client_user_id: CLIENT_USER_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    expect(written).toEqual([]);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('PAIR_REQUEST_STYLIST_NOT_FOUND');
    }
  });
});
