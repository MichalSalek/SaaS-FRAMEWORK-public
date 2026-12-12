import type { Prisma } from '../../prisma/js-client';
import { runWithConcurrency } from '@app/utils/concurrency.utils';
import { clientPairAccessIsCurrent } from '@domain/pairing/pair-access-current';
import { resolvePairSide } from '@domain/messaging/messaging.helpers';
import {
  AccountTypeValue,
  AppointmentStatusValue,
  PairingStatusValue,
} from '@kernel/models/db_models.generated.dto';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import type { AppointmentSide } from '@kernel/domain/appointment/appointment.policy';
import type { CurrentUser } from '@kernel/models/user/user.types';

// One select for every path that returns an AppointmentDto (create, transitions, list): only the
// columns the DTO needs, and for the counterpart a name and photo sources, never an e-mail address.
export const APPOINTMENT_SELECT = {
  id: true,
  stylist_account_id: true,
  client_user_id: true,
  guest_name: true,
  starts_at: true,
  duration_minutes: true,
  note: true,
  session_id: true,
  status: true,
  proposed_by: true,
  cancelled_by: true,
  revision: true,
  created_at: true,
  updated_at: true,
  client_user: {
    select: { name: true, image: true, avatar_url: true, is_active: true },
  },
  stylist_account: {
    select: {
      display_name: true,
      business_name: true,
      created_by_user: {
        select: { image: true, avatar_url: true, is_active: true },
      },
    },
  },
} satisfies Prisma.AppointmentSelect;

export type AppointmentRow = Prisma.AppointmentGetPayload<{
  select: typeof APPOINTMENT_SELECT;
}>;

/**
 * The side the caller acts as: the ACTIVE role ("the account follows the active role"). A user with
 * a stylist and a client account acts as one side at a time. Null = no usable role for appointments.
 */
export const activeAppointmentSide = (
  currentUser: CurrentUser
): AppointmentSide | null => {
  if (
    currentUser.account_type === AccountTypeValue.STYLIST &&
    currentUser.stylist_account
  ) {
    return 'STYLIST';
  }
  if (
    currentUser.account_type === AccountTypeValue.CLIENT &&
    currentUser.client_account
  ) {
    return 'CLIENT';
  }
  return null;
};

/**
 * The caller's side of THIS appointment, or null when she is not a side of it or acts in the other
 * role (the verdict is the same as for a stranger: APPOINTMENT_NOT_FOUND). A guest appointment has
 * only the stylist side.
 */
export const resolveAppointmentSide = (
  appointment: { stylist_account_id: string; client_user_id: string | null },
  currentUser: CurrentUser
): AppointmentSide | null => {
  const active = activeAppointmentSide(currentUser);
  if (active === null) {
    return null;
  }
  const side =
    appointment.client_user_id === null
      ? currentUser.stylist_account?.account_id ===
        appointment.stylist_account_id
        ? 'STYLIST'
        : null
      : resolvePairSide(
          {
            client_user_id: appointment.client_user_id,
            stylist_account_id: appointment.stylist_account_id,
          },
          currentUser
        );
  return side === active ? side : null;
};

export const pairKey = (stylistAccountId: string, clientUserId: string) =>
  `${stylistAccountId}:${clientUserId}`;

/**
 * Pairs (of the given appointments) that are ACTIVE right now with both people active, in one query.
 * It feeds `pair_active` so the screen can offer cancel only on a visit whose pair ended. The
 * operations that act on a pair re-check it under the pair lock, so this is a display hint.
 */
export const loadActivePairKeys = async (
  db: Prisma.TransactionClient,
  appointments: readonly {
    stylist_account_id: string;
    client_user_id: string | null;
  }[]
): Promise<Set<string>> => {
  const seen = new Map<string, { stylist: string; client: string }>();
  for (const appointment of appointments) {
    if (appointment.client_user_id !== null) {
      seen.set(
        pairKey(appointment.stylist_account_id, appointment.client_user_id),
        {
          stylist: appointment.stylist_account_id,
          client: appointment.client_user_id,
        }
      );
    }
  }
  if (seen.size === 0) {
    return new Set();
  }
  const pairs = await db.clientStylistPair.findMany({
    where: {
      status: PairingStatusValue.ACTIVE,
      client_user: { is_active: true },
      stylist_account: { created_by_user: { is_active: true } },
      OR: [...seen.values()].map(pair => ({
        stylist_account_id: pair.stylist,
        client_user_id: pair.client,
      })),
    },
    select: {
      stylist_account_id: true,
      client_user_id: true,
      salon_origin_account_id: true,
    },
  });
  // Two at a time: a list of salon-derived pairs must not take the whole pool at once.
  const current = await runWithConcurrency(pairs, 2, pair =>
    clientPairAccessIsCurrent(
      pair,
      pair.client_user_id,
      pair.stylist_account_id,
      db
    )
  );
  return new Set(
    pairs
      .filter((_pair, index) => current[index])
      .map(pair => pairKey(pair.stylist_account_id, pair.client_user_id))
  );
};

/**
 * True when the pair already holds MAX_OPEN_REQUESTS_PER_PAIR open requests (PENDING, still in the
 * future). Call it under the pair lock (`requireActivePairingLocked_IO`) so a concurrent create or
 * propose-time cannot slip past the count.
 */
export const openRequestLimitReached = async (
  tx: Prisma.TransactionClient,
  pair: { stylistAccountId: string; clientUserId: string },
  now: Date
): Promise<boolean> => {
  const open = await tx.appointment.count({
    where: {
      stylist_account_id: pair.stylistAccountId,
      client_user_id: pair.clientUserId,
      status: AppointmentStatusValue.PENDING,
      starts_at: { gt: now },
    },
  });
  return open >= APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR;
};
