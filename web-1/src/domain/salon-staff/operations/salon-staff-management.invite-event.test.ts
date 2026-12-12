/**
 * inviteStaffMember_IO emits SALON_STAFF_INVITED itself (the route only sends the mail and maps the result).
 *
 * Only a freshly created invitation emits (it carries the one-time token). An already existing
 * invitation, a refused one and a failed write emit nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { inviteStaffMember_IO } from './salon-staff-management.operations';

const emitInfoEvent = vi.hoisted(() => vi.fn());
vi.mock('@app/events/event-bus', () => ({
  emitInfoEvent,
  subscribeToInfoEvent: () => () => undefined,
}));

const accountId = 'salon_test';
const invitation = {
  id: 'invite_test',
  salon_account_id: accountId,
  email: 'new@example.com',
  role: 'EMPLOYEE',
  created_at: new Date(),
  accepted_at: null,
  declined_at: null,
};
const input = {
  accountId,
  email: invitation.email,
  role: 'EMPLOYEE' as const,
  pricingPlan: 'STUDIO' as const,
};

const install = ({
  existing = null as null | typeof invitation,
  members = 0,
  create = async () => invitation,
} = {}) =>
  mockDb({
    clientStylistPair: { findMany: async () => [] },
    stylistAccount: {
      findUnique: async () => ({
        paid_staff_seats: 0,
        pricing_plan: 'STUDIO',
        created_by_user: { email: 'owner@example.com' },
      }),
    },
    staffMember: { count: async () => members },
    salonInvitation: {
      findFirst: async () => existing,
      count: async () => 0,
      create,
    },
  });

describe('inviteStaffMember_IO: business event', () => {
  beforeEach(() => {
    emitInfoEvent.mockReset();
  });

  it('a new invitation emits once, naming the invitation and the salon', async () => {
    install();

    const result = await inviteStaffMember_IO(input);

    expect(result.success && result.data.invitationToken).toBeTruthy();
    expect(emitInfoEvent).toHaveBeenCalledTimes(1);
    expect(emitInfoEvent).toHaveBeenCalledWith(
      APP_EVENTS.INFO.SALON_STAFF.SALON_STAFF_INVITED,
      { invitationId: invitation.id, salonAccountId: accountId }
    );
  });

  it('an already existing invitation (no new token) emits nothing', async () => {
    install({ existing: invitation });

    const result = await inviteStaffMember_IO(input);

    expect(result.success && result.data.invitationToken).toBeUndefined();
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a refused invitation (seat limit) emits nothing', async () => {
    install({ members: 9 });

    const result = await inviteStaffMember_IO(input);

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });

  it('a failed write emits nothing', async () => {
    install({
      create: async () => {
        throw new Error('connection reset');
      },
    });

    const result = await inviteStaffMember_IO(input);

    expect(result.success).toBe(false);
    expect(emitInfoEvent).not.toHaveBeenCalled();
  });
});
