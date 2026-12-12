import { makeClientCurrentUser, makeStylistCurrentUser } from './fixtures';
import type { AppointmentRow } from '@domain/appointment/appointment.helper';

export const NOW = new Date('2026-12-07T10:00:00.000Z');
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const STYLIST_USER = makeStylistCurrentUser();
export const CLIENT_USER = makeClientCurrentUser();
export const STYLIST_ACCOUNT_ID = 'acc_test_0000000000000001';
export const CLIENT_ID = CLIENT_USER.id;

/** A PENDING request of the client, three days ahead, in the shape of APPOINTMENT_SELECT. */
export const makeRow = (
  over: Partial<AppointmentRow> = {}
): AppointmentRow => ({
  id: 'apt_1',
  stylist_account_id: STYLIST_ACCOUNT_ID,
  client_user_id: CLIENT_ID,
  guest_name: null,
  starts_at: new Date(NOW.getTime() + 3 * DAY),
  duration_minutes: 60,
  note: null,
  session_id: null,
  status: 'PENDING',
  proposed_by: 'CLIENT',
  cancelled_by: null,
  revision: 1,
  created_at: NOW,
  updated_at: NOW,
  client_user: {
    name: 'Ala Kowalska',
    image: null,
    avatar_url: null,
    is_active: true,
  },
  stylist_account: {
    display_name: 'Studio Ewy',
    business_name: null,
    created_by_user: { image: null, avatar_url: null, is_active: true },
  },
  ...over,
});

export const makeGuestRow = (over: Partial<AppointmentRow> = {}) =>
  makeRow({
    client_user_id: null,
    client_user: null,
    guest_name: 'Pani z Instagrama',
    status: 'CONFIRMED',
    proposed_by: 'STYLIST',
    ...over,
  });

/**
 * The same row three days after the REAL clock, for suites that drive handlers (they read
 * Date.now(), so a row dated from the fixed NOW above is in the past once that date goes by).
 */
export const makeLiveRow = (
  over: Partial<AppointmentRow> = {}
): AppointmentRow =>
  makeRow({ starts_at: new Date(Date.now() + 3 * DAY), ...over });
