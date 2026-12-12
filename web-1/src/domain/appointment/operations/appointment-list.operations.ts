import { DB_CLIENT } from '@app/db/db.client';
import { databaseFailure } from '@app/errors/error-result.helpers';
import type {
  DatabaseError,
  UnauthorizedError,
  ValidationError,
} from '@kernel/application/common-errors.types';
import type { OperationResult } from '@kernel/application/result.types';
import { failure, success } from '@kernel/application/result.types';
import { TIME } from '@kernel/application/constants.config';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import {
  AccountTypeValue,
  AppointmentStatusValue,
} from '@kernel/models/db_models.generated.dto';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import type { CurrentUser } from '@kernel/models/user/user.types';
import { parsePgSafeDate } from '@kernel/policies/validation/validation.utils';
import { z } from 'zod';
import type { Prisma } from '../../../prisma/js-client';
import {
  activeAppointmentSide,
  APPOINTMENT_SELECT,
  loadActivePairKeys,
} from '../appointment.helper';
import { mapAppointmentToDto } from '../appointment.mapper';

/**
 * Rows a range answer may hold. A 62-day window of one stylist is a few hundred rows; this stops a
 * runaway client from reading an unbounded set, it is not a product limit.
 */
const RANGE_ROWS_MAX = 1000;

// DECISION: `from` and `to` are ISO instants with an explicit offset, the same format `starts_at` takes on
// create. `new Date('2027-01-10')` or `new Date('Jan 10 2027')` would otherwise be read in the server's
// timezone (found by the API audit), and a window must mean the same instants on every host.
const instantWithOffset = z.iso.datetime({ offset: true });
const parseInstant = (value: string | undefined): Date | null =>
  value !== undefined && instantWithOffset.safeParse(value).success
    ? parsePgSafeDate(value)
    : null;

const invalid = (field: string, message: string) =>
  failure({ type: 'VALIDATION_ERROR' as const, field, message });

/**
 * The caller's calendar.
 * - `from`..`to` (ISO instants, `to` exclusive, at most LIST_RANGE_MAX_DAYS wide): every appointment
 *   starting in the window, oldest first.
 * - `client_user_id` (stylist only): that client's appointments of THIS stylist. Without a window it
 *   is the client-card history: the latest CLIENT_HISTORY_LIMIT, newest first, past and upcoming.
 * - `awaiting_me`: PENDING requests the caller has to answer (the other side proposed), still in the
 *   future, soonest first, capped at AWAITING_LIMIT, whatever the window or filter.
 * Reads only the caller's own side (`stylist_account_id` or `client_user_id`), so a foreign
 * appointment cannot appear. Counterparts carry a name and a photo, never an e-mail address.
 */
export const listAppointments_IO = async ({
  currentUser,
  from,
  to,
  client_user_id,
  now = new Date(),
}: {
  currentUser: CurrentUser;
  from?: string;
  to?: string;
  client_user_id?: string;
  now?: Date;
}): Promise<
  OperationResult<
    { appointments: AppointmentDto[]; awaiting_me: AppointmentDto[] },
    UnauthorizedError | ValidationError | DatabaseError
  >
> => {
  const side = activeAppointmentSide(currentUser);
  if (side === null) {
    return failure({
      type: 'UNAUTHORIZED',
      reason: 'WRONG_ACCOUNT_TYPE',
      requiredAccountType: AccountTypeValue.STYLIST,
    });
  }
  if (client_user_id !== undefined && side !== 'STYLIST') {
    return invalid('client_user_id', 'Only the stylist can filter by client');
  }

  let window: { gte: Date; lt: Date } | null = null;
  if (from !== undefined || to !== undefined || client_user_id === undefined) {
    const start = parseInstant(from);
    const end = parseInstant(to);
    if (!start) {
      return invalid('from', 'from must be an ISO date-time with an offset');
    }
    if (!end) {
      return invalid('to', 'to must be an ISO date-time with an offset');
    }
    if (end.getTime() <= start.getTime()) {
      return invalid('to', 'to must be after from');
    }
    if (
      end.getTime() - start.getTime() >
      APPOINTMENT_CONFIG.LIST_RANGE_MAX_DAYS * TIME.MS_PER_DAY
    ) {
      return invalid(
        'to',
        `The range is at most ${APPOINTMENT_CONFIG.LIST_RANGE_MAX_DAYS} days`
      );
    }
    window = { gte: start, lt: end };
  }

  const own: Prisma.AppointmentWhereInput =
    side === 'STYLIST'
      ? { stylist_account_id: currentUser.stylist_account?.account_id ?? '' }
      : { client_user_id: currentUser.id };

  try {
    const [listed, awaiting] = await Promise.all([
      DB_CLIENT.use.appointment.findMany({
        where: {
          ...own,
          ...(client_user_id !== undefined && { client_user_id }),
          ...(window && { starts_at: window }),
        },
        select: APPOINTMENT_SELECT,
        orderBy: window
          ? [{ starts_at: 'asc' }, { id: 'asc' }]
          : [{ starts_at: 'desc' }, { id: 'desc' }],
        take: window ? RANGE_ROWS_MAX : APPOINTMENT_CONFIG.CLIENT_HISTORY_LIMIT,
      }),
      DB_CLIENT.use.appointment.findMany({
        where: {
          ...own,
          status: AppointmentStatusValue.PENDING,
          proposed_by: side === 'STYLIST' ? 'CLIENT' : 'STYLIST',
          starts_at: { gt: now },
        },
        select: APPOINTMENT_SELECT,
        orderBy: [{ starts_at: 'asc' }, { id: 'asc' }],
        take: APPOINTMENT_CONFIG.AWAITING_LIMIT,
      }),
    ]);

    const activePairs = await loadActivePairKeys(DB_CLIENT.use, [
      ...listed,
      ...awaiting,
    ]);
    const toDto = (row: (typeof listed)[number]) =>
      mapAppointmentToDto(row, side, { activePairs, now });
    return success({
      appointments: listed.map(toDto),
      awaiting_me: awaiting.map(toDto),
    });
  } catch (error) {
    return databaseFailure('listAppointments_IO', error);
  }
};
