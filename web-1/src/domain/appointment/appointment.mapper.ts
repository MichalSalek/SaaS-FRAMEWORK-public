import { resolvePersonAvatarUrl } from '@kernel/domain/user/avatar.policy';
import type { AppointmentSide } from '@kernel/domain/appointment/appointment.policy';
import type {
  AppointmentCounterpartDto,
  AppointmentDto,
} from '@kernel/models/appointment/appointment.dto';
import { AppointmentStatusValue } from '@kernel/models/db_models.generated.dto';
import { pairKey, type AppointmentRow } from './appointment.helper';

const counterpartOf = (
  row: AppointmentRow,
  mySide: AppointmentSide
): AppointmentCounterpartDto | null => {
  if (mySide === 'STYLIST') {
    if (row.client_user_id === null) {
      return null;
    }
    // Server-side mask, like the pair lists: a soft-deleted or disabled client leaks neither name
    // nor photo. A nameless client stays '' (never the e-mail: it is not even selected).
    const inactive = row.client_user?.is_active !== true;
    return {
      id: row.client_user_id,
      display_name: inactive ? '' : (row.client_user?.name?.trim() ?? ''),
      avatar_url:
        inactive || !row.client_user
          ? null
          : resolvePersonAvatarUrl(row.client_user),
    };
  }
  const stylist = row.stylist_account;
  const inactive = stylist.created_by_user.is_active !== true;
  return {
    id: row.stylist_account_id,
    display_name: inactive
      ? ''
      : stylist.display_name?.trim() || stylist.business_name?.trim() || '',
    avatar_url: inactive
      ? null
      : resolvePersonAvatarUrl(stylist.created_by_user),
  };
};

/**
 * Row to wire DTO from the caller's side. `activePairs` comes from `loadActivePairKeys`; a guest
 * appointment is never `pair_active`. Timestamps stay `Date` (the contract's wire schema accepts
 * them and JSON turns them into ISO strings).
 */
export const mapAppointmentToDto = (
  row: AppointmentRow,
  mySide: AppointmentSide,
  context: { activePairs: ReadonlySet<string>; now: Date }
): AppointmentDto => {
  const isGuest = row.client_user_id === null;
  return {
    id: row.id,
    stylist_account_id: row.stylist_account_id,
    client_user_id: row.client_user_id,
    my_side: mySide,
    counterpart: counterpartOf(row, mySide),
    is_guest: isGuest,
    guest_name: row.guest_name,
    starts_at: row.starts_at.toISOString(),
    duration_minutes: row.duration_minutes,
    note: row.note,
    session_id: row.session_id,
    status: row.status,
    proposed_by: row.proposed_by,
    cancelled_by: row.cancelled_by,
    revision: row.revision,
    awaiting_me:
      row.status === AppointmentStatusValue.PENDING &&
      row.proposed_by !== mySide &&
      row.starts_at.getTime() > context.now.getTime(),
    pair_active:
      row.client_user_id !== null &&
      context.activePairs.has(
        pairKey(row.stylist_account_id, row.client_user_id)
      ),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
};
