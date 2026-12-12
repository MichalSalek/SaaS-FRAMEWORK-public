/**
 * acceptSalonInvitationToken_IO emits SALON_STAFF_INVITATION_ACCEPTED itself (the route only maps the result).
 *
 * It names the new member, so it emits only when the invitee already has an account. A person without one
 * is attached later; a DECLINE and an invalid token emit nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { mockDb } from '../../test-utils/mockApiHandler';
import { acceptSalonInvitationToken_IO } from './salon-invitation-token.service';

const emitInfoEvent = vi.hoisted(() => vi.fn());
vi.mock('@app/events/event-bus', () => ({
  emitInfoEvent,
  subscribeToInfoEvent: () => () => undefined,
}));
vi.mock('@domain/email/operations/free-email.salon-access', () => ({
  finishFreeForSalonAccess_IO: vi.fn(async () => undefined),
}));

const token = 'a'.repeat(43);
const SALON_ID = 'salon_test';
const row = (overrides = {}) => ({
  id: 'inv_test',
  salon_account_id: SALON_ID,
  email: 'stylist@example.com',
  expires_at: new Date(Date.now() + 10000),
  accepted_at: null,
  declined_at: null,
  salon: {
    business_name: 'Salon',
    display_name: 'Owner',
    created_by_user: { is_active: true, disabled_at: null },
  },
  ...overrides,
});

// The invitation is read twice: the lookup by token hash, then the re-read after the write.
const mockAcceptance = (invitee: unknown) => {
  let reads = 0;
  mockDb({
    salonInvitation: {
      findUnique: async () =>
        ++reads === 1 ? row() : { accepted_at: new Date(), declined_at: null },
      updateMany: async () => ({ count: 1 }),
    },
    user: { findFirst: async () => invitee },
  });
};

describe('acceptSalonInvitationToken_IO: business event', () => {
  beforeEach(() => {
    emitInfoEvent.mockReset();
  });

  it('an invitee with a stylist account: emits once, naming the salon and her user id', async () => {
    mockAcceptance({ id: 'usr_member_1', stylist_account: null });

    const result = await acceptSalonInvitationToken_IO({ token });

    expect(result.success && result.data.status).toBe('ACCEPTED');
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.SALON_STAFF.SALON_STAFF_INVITATION_ACCEPTED,
      { salonAccountId: SALON_ID, memberUserId: 'usr_member_1' }
    );
  });

  it('an address with no account yet emits nothing (nobody to name)', async () => {
    mockAcceptance(null);

    const result = await acceptSalonInvitationToken_IO({ token });

    expect(result.success && result.data.status).toBe('ACCEPTED');
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('an invalid token emits nothing', async () => {
    mockDb({ salonInvitation: { findUnique: async () => null } });

    const result = await acceptSalonInvitationToken_IO({ token });

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a DECLINE emits nothing', async () => {
    mockDb({
      salonInvitation: {
        findUnique: async () => row(),
        updateMany: async () => ({ count: 1 }),
      },
    });

    const result = await acceptSalonInvitationToken_IO({
      token,
      response: 'DECLINE',
    });

    expect(result.success && result.data.status).toBe('DECLINED');
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });
});
