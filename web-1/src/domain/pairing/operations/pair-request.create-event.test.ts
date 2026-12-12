/**
 * createPairRequest_IO emits PAIR_REQUEST_SENT itself (the route only maps the result).
 *
 * Only a request that was really created or reactivated, with a recipient to tell, emits. A repeat
 * POST, an already-paired client, a refused request and a muted stylist emit nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { createPairRequest_IO } from './pair-request.operations';
import {
  CLIENT_USER_ID,
  PAIR_ID,
  STYLIST_ACCOUNT_ID,
  mockCreateScenario,
} from './pair-request.test-fixtures';

const emitInfoEvent = vi.hoisted(() => vi.fn());
vi.mock('@app/events/event-bus', () => ({
  emitInfoEvent,
  subscribeToInfoEvent: () => () => undefined,
}));

const send = () =>
  createPairRequest_IO({
    client_user_id: CLIENT_USER_ID,
    stylist_account_id: STYLIST_ACCOUNT_ID,
    client_name: 'Kasia',
  });

describe('createPairRequest_IO: business event', () => {
  beforeEach(() => {
    emitInfoEvent.mockReset();
  });

  it('a new request emits PAIR_REQUEST_SENT once, with the recipient, the sender name and the pair id', async () => {
    mockCreateScenario();

    const result = await send();

    expect(result.success).toBe(true);
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.PAIRING.PAIR_REQUEST_SENT,
      {
        stylistUserId: 'usr_owner_000000000000001',
        stylistEmail: 'ola@example.com',
        stylistName: 'Ola',
        clientName: 'Kasia',
        pairId: PAIR_ID,
        clientUserId: CLIENT_USER_ID,
      }
    );
  });

  it('a request without a sender name carries clientName null', async () => {
    mockCreateScenario();

    await createPairRequest_IO({
      client_user_id: CLIENT_USER_ID,
      stylist_account_id: STYLIST_ACCOUNT_ID,
    });

    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.PAIRING.PAIR_REQUEST_SENT,
      expect.objectContaining({ clientName: null })
    );
  });

  it('a request already waiting (PENDING) emits nothing', async () => {
    mockCreateScenario({ existingPair: { id: PAIR_ID, status: 'PENDING' } });

    const result = await send();

    expect(result.success && result.data.created).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('an already connected client (ACTIVE) emits nothing', async () => {
    mockCreateScenario({ existingPair: { id: PAIR_ID, status: 'ACTIVE' } });

    const result = await send();

    expect(result.success && result.data.status).toBe('ALREADY_PAIRED');
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a refused request (inactive stylist) emits nothing', async () => {
    mockCreateScenario({ accountStatus: 'DISABLED' });

    const result = await send();

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a request after the stylist cut the pair is refused and emits nothing', async () => {
    mockCreateScenario({
      existingPair: { id: PAIR_ID, status: 'REVOKED', revoked_by: 'STYLIST' },
    });

    const result = await send();

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a reactivated REVOKED pair (client side) emits once', async () => {
    mockCreateScenario({
      existingPair: { id: PAIR_ID, status: 'REVOKED', revoked_by: 'CLIENT' },
    });

    const result = await send();

    expect(result.success && result.data.created).toBe(true);
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
  });
});
