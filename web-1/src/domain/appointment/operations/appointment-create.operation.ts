import { DB_CLIENT } from '@app/db/db.client';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { requireActivePairingLocked_IO } from '@domain/visit/operations/visit-common.operations';
import { requireStylistAccount } from '@domain/_shared/guards/account-guards';
import type {
  DatabaseError,
  UnauthorizedError,
  ValidationError,
} from '@kernel/application/common-errors.types';
import type { OperationResult } from '@kernel/application/result.types';
import { failure, success } from '@kernel/application/result.types';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import type { AppointmentError } from '@kernel/domain/appointment/appointment-errors.types';
import {
  checkAppointmentStart,
  decideAppointmentCreate,
  otherSide,
  reminderSentAtFor,
} from '@kernel/domain/appointment/appointment.policy';
import type { ClientUnauthorizedAccessError } from '@kernel/domain/client/client-errors.types';
import type { SessionContainerNotFoundError } from '@kernel/domain/session-container/session-container-errors.types';
import {
  AppointmentStatusValue,
  type AppointmentStatus,
} from '@kernel/models/db_models.generated.dto';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import type { CurrentUser } from '@kernel/models/user/user.types';
import {
  activeAppointmentSide,
  APPOINTMENT_SELECT,
  loadActivePairKeys,
  openRequestLimitReached,
} from '../appointment.helper';
import { mapAppointmentToDto } from '../appointment.mapper';
import {
  collectAppointmentNotifications,
  type AppointmentPostCommitEffect,
} from '../appointment-notify.helper';

export type AppointmentWriteResult = {
  appointment: AppointmentDto;
  /** Run after the transaction committed (`scheduleAppointmentEffects`). */
  effects: AppointmentPostCommitEffect[];
};

export type AppointmentWriteError =
  | AppointmentError
  | ClientUnauthorizedAccessError
  | SessionContainerNotFoundError
  | UnauthorizedError
  | ValidationError
  | DatabaseError;

export const APPOINTMENT_CREATE_DEDUP_WINDOW_MS = 10_000;

const blankToNull = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * Creates an appointment.
 * - CLIENT: asks her stylist for a time (`counterpart_id` = stylist account id): PENDING, needs an
 *   ACTIVE pair and an active stylist, at most MAX_OPEN_REQUESTS_PER_PAIR open requests.
 * - STYLIST with `counterpart_id` (the client's user id): a time agreed by phone, CONFIRMED at once,
 *   the client is told. Needs an ACTIVE pair.
 * - STYLIST without `counterpart_id`: a guest appointment, CONFIRMED, no pair, no cap, no
 *   notification, an optional `guest_name`.
 * A paired create runs under the pair lock (`requireActivePairingLocked_IO`), so the cap is counted
 * and the row inserted without a concurrent create or a revoke in between.
 * Test: tests/postgres/appointment.pg.test.ts (parallel creates against the cap; not a revoke race).
 */
export const createAppointment_IO = async ({
  currentUser,
  counterpart_id,
  starts_at,
  duration_minutes,
  note,
  session_id,
  guest_name,
  now = new Date(),
}: {
  currentUser: CurrentUser;
  counterpart_id?: string | undefined;
  starts_at: string;
  duration_minutes?: number | undefined;
  note?: string | undefined;
  session_id?: string | undefined;
  guest_name?: string | undefined;
  now?: Date;
}): Promise<OperationResult<AppointmentWriteResult, AppointmentWriteError>> => {
  const side = activeAppointmentSide(currentUser);
  if (side === null) {
    return failure({
      type: 'UNAUTHORIZED',
      reason: 'WRONG_ACCOUNT_TYPE',
      requiredAccountType: 'STYLIST',
    });
  }
  const ownStylistAccount =
    side === 'STYLIST' ? requireStylistAccount(currentUser) : null;
  if (ownStylistAccount !== null && !ownStylistAccount.success) {
    return ownStylistAccount;
  }
  const missingCounterpart = side === 'CLIENT' && counterpart_id === undefined;
  const isGuest = side === 'STYLIST' && counterpart_id === undefined;
  const decision = decideAppointmentCreate({ side, isGuest });
  if (missingCounterpart || !decision.allowed) {
    return failure({
      type: 'VALIDATION_ERROR',
      field: 'counterpart_id',
      message: 'counterpart_id is required',
    });
  }

  const startsAt = new Date(starts_at);
  const refusal = checkAppointmentStart(startsAt, now);
  if (refusal === 'IN_PAST') {
    return failure({ type: 'APPOINTMENT_IN_PAST' });
  }
  if (refusal === 'TOO_FAR') {
    return failure({
      type: 'APPOINTMENT_TOO_FAR',
      horizonDays: APPOINTMENT_CONFIG.HORIZON_DAYS,
    });
  }

  const stylistAccountId =
    ownStylistAccount?.success === true
      ? ownStylistAccount.data.account_id
      : (counterpart_id ?? '');
  const clientUserId = isGuest
    ? null
    : side === 'STYLIST'
      ? (counterpart_id ?? '')
      : currentUser.id;
  const status: AppointmentStatus =
    decision.status === 'PENDING'
      ? AppointmentStatusValue.PENDING
      : AppointmentStatusValue.CONFIRMED;
  const baseData = {
    stylist_account_id: stylistAccountId,
    starts_at: startsAt,
    duration_minutes: duration_minutes ?? null,
    note: blankToNull(note),
    status,
    proposed_by: decision.proposed_by,
    reminder_sent_at: reminderSentAtFor({
      status: decision.status,
      startsAt,
      now,
      isGuest,
    }),
  };

  try {
    if (clientUserId === null) {
      // A guest is the stylist's own note: nobody to lock, count or notify, and no session (it
      // belongs to a pair).
      if (session_id !== undefined) {
        return failure({
          type: 'VALIDATION_ERROR',
          field: 'session_id',
          message: 'A guest appointment has no session',
        });
      }
      const created = await DB_CLIENT.use.appointment.create({
        data: {
          ...baseData,
          client_user_id: null,
          guest_name: blankToNull(guest_name),
        },
        select: APPOINTMENT_SELECT,
      });
      return success({
        appointment: mapAppointmentToDto(created, 'STYLIST', {
          activePairs: new Set(),
          now,
        }),
        effects: [],
      });
    }

    const pairedClientUserId = clientUserId;
    return await DB_CLIENT.use.$transaction(
      async (
        tx
      ): Promise<
        OperationResult<AppointmentWriteResult, AppointmentWriteError>
      > => {
        const barrier = await requireActivePairingLocked_IO(
          tx,
          pairedClientUserId,
          stylistAccountId,
          { requireActiveStylist: true }
        );
        if (!barrier.success) {
          return barrier;
        }

        if (session_id !== undefined) {
          // The session must be this client's own and shared with this stylist: a foreign id is the
          // same 404 as a missing one.
          const session = await tx.sessionContainer.findFirst({
            where: {
              id: session_id,
              stylist_account_id: stylistAccountId,
              client_account: { created_by_user_id: pairedClientUserId },
            },
            select: { id: true },
          });
          if (!session) {
            return failure({
              type: 'SESSION_CONTAINER_NOT_FOUND',
              sessionId: session_id,
            });
          }
        }

        // DECISION: a 10 s window against a double tap, a client retry after a lost answer or a
        // second device: the same author, pair and start time return the first appointment, with
        // no second row and no second notification or e-mail to the other side. The check runs
        // under the pair row lock taken above, so parallel twins serialize on it and the second
        // sees the first's committed row (same rule as MANUAL_VISIT_DEDUP_WINDOW_MS).
        // Test: web-1/src/domain/appointment/operations/appointment-create.dedup.test.ts
        const twin = await tx.appointment.findFirst({
          where: {
            stylist_account_id: stylistAccountId,
            client_user_id: pairedClientUserId,
            starts_at: startsAt,
            proposed_by: decision.proposed_by,
            status,
            created_at: {
              gte: new Date(now.getTime() - APPOINTMENT_CREATE_DEDUP_WINDOW_MS),
            },
          },
          orderBy: { created_at: 'desc' },
          select: APPOINTMENT_SELECT,
        });
        if (twin) {
          return success({
            appointment: mapAppointmentToDto(twin, side, {
              activePairs: await loadActivePairKeys(tx, [twin]),
              now,
            }),
            effects: [],
          });
        }

        if (decision.status === 'PENDING') {
          if (
            await openRequestLimitReached(
              tx,
              { stylistAccountId, clientUserId: pairedClientUserId },
              now
            )
          ) {
            return failure({
              type: 'APPOINTMENT_OPEN_LIMIT',
              limit: APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR,
            });
          }
        }

        const created = await tx.appointment.create({
          data: {
            ...baseData,
            client_user_id: pairedClientUserId,
            session_id: session_id ?? null,
          },
          select: APPOINTMENT_SELECT,
        });
        const effects = decision.notify
          ? await collectAppointmentNotifications(
              {
                kind: decision.notify.kind,
                recipient: decision.notify.recipient,
                actorUserId: currentUser.id,
                actorSide: otherSide(decision.notify.recipient),
              },
              created,
              tx
            )
          : [];
        return success({
          // The pair lock above proved the pair ACTIVE for this transaction.
          appointment: mapAppointmentToDto(created, side, {
            activePairs: await loadActivePairKeys(tx, [created]),
            now,
          }),
          effects,
        });
      }
    );
  } catch (error) {
    return databaseFailure('createAppointment_IO', error);
  }
};
