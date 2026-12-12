/**
 * closeSessionContainer_IO emits SESSION_CONTAINER_CLOSED itself (the route only maps the result).
 *
 * The client learns that her STYLIST closed the session after the visit; a client closing her own
 * session tells nobody. The event goes out only on success, with the ids the listener needs.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';
import { mockSessionActivityDb } from '../../../test-utils/session-activity-unit.fixture';
import { closeSessionContainer_IO } from './session-container-lifecycle.operations';

const emitInfoEvent = vi.hoisted(() => vi.fn());
vi.mock('@app/events/event-bus', () => ({
  emitInfoEvent,
  subscribeToInfoEvent: () => () => undefined,
}));

const SESSION_ID = 'sess_test_000000000000001';
const CLIENT_ACCOUNT_ID = 'cli_test_0000000000000001';
const STYLIST_ACCOUNT_ID = 'acc_stylist_0000000000001';
const CLIENT_USER_ID = 'usr_client_00000000000001';
const ACTOR_USER_ID = 'usr_actor_000000000000001';

const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: SESSION_ID,
  client_account_id: CLIENT_ACCOUNT_ID,
  stylist_account_id: STYLIST_ACCOUNT_ID,
  name: null,
  lifecycle_state: SessionContainerLifecycleStateValue.SHARED,
  stylist_note: null,
  client_note: null,
  shared_at: new Date('2026-01-01T00:00:00.000Z'),
  expires_at: new Date(Date.now() + 60 * 60 * 1000),
  closed_at: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
  _count: { photos: 0, uploads: 0 },
  ...overrides,
});

const closedRow = () =>
  makeRow({
    lifecycle_state: SessionContainerLifecycleStateValue.CLOSED,
    closed_at: new Date(),
  });

const mockStylistScenario = (update: () => Promise<unknown>) =>
  mockSessionActivityDb(
    {
      sessionContainer: { findUnique: async () => makeRow(), update },
      clientAccount: {
        findUnique: async () => ({ created_by_user_id: CLIENT_USER_ID }),
      },
      clientStylistPair: { findFirst: async () => ({ id: 'pair_1' }) },
    },
    CLIENT_USER_ID
  );

const closeAsStylist = () =>
  closeSessionContainer_IO({
    client_account_id: undefined,
    stylist_account_id: STYLIST_ACCOUNT_ID,
    session_id: SESSION_ID,
    user_id: ACTOR_USER_ID,
  });

describe('closeSessionContainer_IO: business event', () => {
  beforeEach(() => {
    emitInfoEvent.mockReset();
  });

  it('the assigned stylist closing emits SESSION_CONTAINER_CLOSED once, with the closer and both accounts', async () => {
    mockStylistScenario(async () => closedRow());

    const result = await closeAsStylist();

    expect(result.success).toBe(true);
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.SESSION_CONTAINER.SESSION_CONTAINER_CLOSED,
      {
        sessionId: SESSION_ID,
        clientAccountId: CLIENT_ACCOUNT_ID,
        stylistAccountId: STYLIST_ACCOUNT_ID,
        closedByUserId: ACTOR_USER_ID,
      }
    );
  });

  it('the owning client closing her own session tells nobody', async () => {
    mockSessionActivityDb(
      {
        sessionContainer: {
          findUnique: async () => makeRow(),
          update: async () => closedRow(),
        },
      },
      CLIENT_USER_ID
    );

    const result = await closeSessionContainer_IO({
      client_account_id: CLIENT_ACCOUNT_ID,
      stylist_account_id: undefined,
      session_id: SESSION_ID,
      user_id: ACTOR_USER_ID,
    });

    expect(result.success).toBe(true);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a refused close (stylist without an active pairing) emits nothing', async () => {
    mockSessionActivityDb(
      {
        sessionContainer: { findUnique: async () => makeRow() },
        clientAccount: {
          findUnique: async () => ({ created_by_user_id: CLIENT_USER_ID }),
        },
        clientStylistPair: { findFirst: async () => null },
      },
      CLIENT_USER_ID
    );

    const result = await closeAsStylist();

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a failed write emits nothing (the event follows the commit, never precedes it)', async () => {
    mockStylistScenario(async () => {
      throw new Error('connection reset');
    });

    const result = await closeAsStylist();

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });
});
