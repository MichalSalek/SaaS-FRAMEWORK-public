/**
 * respondToStaffInvitation_IO emits SALON_STAFF_INVITATION_ACCEPTED itself (the route only maps the result).
 *
 * Only an ACCEPT this request really applied tells the salon owner. A replay, a DECLINE and a refused
 * answer emit nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { respondToStaffInvitation_IO } from './salon-staff-invitation.operations';

const emitInfoEvent = vi.hoisted(() => vi.fn());
vi.mock('@app/events/event-bus', () => ({
  emitInfoEvent,
  subscribeToInfoEvent: () => () => undefined,
}));
vi.mock('@domain/email/operations/free-email.salon-access', () => ({
  finishFreeForSalonAccess_IO: vi.fn(async () => undefined),
}));
vi.mock('../salon-invitation-token.service', () => ({
  attachAcceptedSalonInvitations_IO: vi.fn(async () => undefined),
}));

const INVITEE = 'usr_invitee_000000000001';
const STAFF_ID = 'stf_0000000000000000001';
const SALON_ID = 'sa_00000000000000000001';
const EMAIL = 'invitee@example.com';

const answer = (response: 'ACCEPT' | 'DECLINE') =>
  respondToStaffInvitation_IO({
    userId: INVITEE,
    staffMemberId: STAFF_ID,
    response,
  });

// Invitee without an e-mail invitation: the StaffMember row path.
const mockStaffMemberPath = ({
  updated = 1,
  existing = null as null | { accepted_at: Date | null },
  deleted = 1,
} = {}) =>
  mockDb({
    user: { findUnique: async () => null },
    staffMember: {
      updateMany: async () => ({ count: updated }),
      findFirst: async () =>
        updated > 0
          ? { stylist_account_id: SALON_ID }
          : existing === null
            ? null
            : { ...existing, stylist_account_id: SALON_ID },
      deleteMany: async () => ({ count: deleted }),
    },
  });

describe('respondToStaffInvitation_IO: business event', () => {
  beforeEach(() => {
    emitInfoEvent.mockReset();
  });

  it('an applied ACCEPT (StaffMember row) emits once, naming the salon and the new member', async () => {
    mockStaffMemberPath();

    const result = await answer('ACCEPT');

    expect(result.success && result.data.applied).toBe(true);
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.SALON_STAFF.SALON_STAFF_INVITATION_ACCEPTED,
      { salonAccountId: SALON_ID, memberUserId: INVITEE }
    );
  });

  it('an applied ACCEPT of an e-mail invitation emits once', async () => {
    mockDb({
      user: { findUnique: async () => ({ email: EMAIL }) },
      salonInvitation: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: STAFF_ID, salon_account_id: SALON_ID })
          .mockResolvedValueOnce({ accepted_at: new Date() }),
        updateMany: async () => ({ count: 1 }),
      },
    });

    const result = await answer('ACCEPT');

    expect(result.success && result.data.applied).toBe(true);
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.SALON_STAFF.SALON_STAFF_INVITATION_ACCEPTED,
      { salonAccountId: SALON_ID, memberUserId: INVITEE }
    );
  });

  it('a replayed ACCEPT (already accepted, not applied) emits nothing', async () => {
    mockStaffMemberPath({ updated: 0, existing: { accepted_at: new Date() } });

    const result = await answer('ACCEPT');

    expect(result.success && result.data.applied).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a refused ACCEPT (foreign or missing invitation) emits nothing', async () => {
    mockStaffMemberPath({ updated: 0 });

    const result = await answer('ACCEPT');

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a DECLINE emits nothing', async () => {
    mockStaffMemberPath();

    const result = await answer('DECLINE');

    expect(result.success && result.data.status).toBe('DECLINED');
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a failed write emits nothing', async () => {
    mockDb({
      user: { findUnique: async () => null },
      staffMember: {
        updateMany: async () => {
          throw new Error('connection reset');
        },
      },
    });

    const result = await answer('ACCEPT');

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });
});
