import { DB_CLIENT } from '@app/db/db.client';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { requireActivePairingLocked_IO } from '@domain/visit/operations/visit-common.operations';
import { requireStylistAccount } from '@domain/_shared/guards/account-guards';
import type { Prisma } from '../../../prisma/js-client';
import type { OperationResult } from '@kernel/application/result.types';
import { failure, success } from '@kernel/application/result.types';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import {
  checkAppointmentStart,
  decideAppointmentTransition,
  otherSide,
  reminderSentAtFor,
  type AppointmentAction,
} from '@kernel/domain/appointment/appointment.policy';
import type { CurrentUser } from '@kernel/models/user/user.types';
import {
  APPOINTMENT_SELECT,
  loadActivePairKeys,
  resolveAppointmentSide,
  type AppointmentRow,
} from '../appointment.helper';
import { mapAppointmentToDto } from '../appointment.mapper';
import { collectAppointmentNotifications } from '../appointment-notify.helper';
import type {
  AppointmentWriteError,
  AppointmentWriteResult,
} from './appointment-create.operation';

type TransitionRequest =
  | { kind: 'ACTION'; action: 'CONFIRM' | 'DECLINE' | 'CANCEL' }
  | {
      kind: 'PROPOSE_TIME';
      starts_at: string;
      duration_minutes: number | undefined;
    };

type TransitionResult = OperationResult<
  AppointmentWriteResult,
  AppointmentWriteError
>;

const policyAction = (request: TransitionRequest): AppointmentAction =>
  request.kind === 'ACTION' ? request.action : 'PROPOSE_TIME';

// DECISION: every action sends the `revision` the caller saw and the write is ONE conditional UPDATE
// on (id, status, revision). Zero rows means the appointment moved on between the read and the write
// (another side acted, or the same side twice): it is re-read to tell NOT_FOUND from STALE and
// nothing is written. CONFIRM does not bump the revision (it is the answer to what the caller saw);
// PROPOSE_TIME (the stylist moving the time, CONFIRMED at once) bumps it, so a confirm of the old time
// can never land on the new one. CONFIRM and PROPOSE_TIME also take the pair lock (they need an
// ACTIVE pair and an active stylist); CANCEL and DECLINE do not, so they stay possible on a revoked
// pair. A guest appointment has no pair and never locks. Test: tests/postgres/appointment.pg.test.ts
// (10 parallel confirms, confirm against reschedule and cancel; not a revoke racing a confirm).

// DECISION: appointments follow the rule of every other stylist write (`requireStylistAccount`: only
// ACTIVE/EXPIRING accounts write; EXPIRED and NOT_ACTIVE get ACCOUNT_INACTIVE, as for gallery, visits
// and session accept). So every STYLIST-side transition (CONFIRM, DECLINE, CANCEL, PROPOSE_TIME, a
// guest appointment too) is refused for a lapsed stylist, also the ones that take no pair lock. The
// client's side stays open: her WITHDRAW (CANCEL) takes no lock and never looks at the stylist's
// plan. Her CONFIRM and a client create toward the stylist go through the pair lock, whose
// `requireActiveStylist` clause also demands an ACTIVE/EXPIRING stylist account (see lockActivePair).
const transition_IO = async ({
  currentUser,
  appointment_id,
  revision,
  request,
  now,
}: {
  currentUser: CurrentUser;
  appointment_id: string;
  revision: number;
  request: TransitionRequest;
  now: Date;
}): Promise<TransitionResult> => {
  const load = (tx: Prisma.TransactionClient) =>
    tx.appointment.findUnique({
      where: { id: appointment_id },
      select: APPOINTMENT_SELECT,
    });
  const notFound = failure({
    type: 'APPOINTMENT_NOT_FOUND' as const,
    appointmentId: appointment_id,
  });

  try {
    return await DB_CLIENT.use.$transaction(
      async (tx): Promise<TransitionResult> => {
        let row: AppointmentRow | null = await load(tx);
        const firstSide = row ? resolveAppointmentSide(row, currentUser) : null;
        if (!row || firstSide === null) {
          return notFound;
        }

        // A lapsed stylist writes nothing (same error as every other stylist write). After the
        // NOT_FOUND verdict, so a stranger still learns nothing.
        if (firstSide === 'STYLIST') {
          const account = requireStylistAccount(currentUser);
          if (!account.success) {
            return account;
          }
        }

        // A client's PROPOSE_TIME is refused by the policy: it needs no pair lock to say so.
        const needsPair =
          row.client_user_id !== null &&
          (request.kind === 'PROPOSE_TIME'
            ? firstSide === 'STYLIST'
            : request.action === 'CONFIRM');
        if (needsPair && row.client_user_id !== null) {
          const barrier = await requireActivePairingLocked_IO(
            tx,
            row.client_user_id,
            row.stylist_account_id,
            { requireActiveStylist: true }
          );
          if (!barrier.success) {
            return barrier;
          }
          // The lock may have waited for a concurrent writer: decide on what is committed now.
          row = await load(tx);
          if (!row) {
            return notFound;
          }
        }
        const side = resolveAppointmentSide(row, currentUser);
        if (side === null) {
          return notFound;
        }

        if (row.revision !== revision) {
          return failure({
            type: 'APPOINTMENT_STALE',
            appointmentId: appointment_id,
          });
        }

        const isGuest = row.client_user_id === null;
        const decision = decideAppointmentTransition({
          status: row.status,
          proposed_by: row.proposed_by,
          isGuest,
          startsAt: row.starts_at,
          now,
          side,
          action: policyAction(request),
        });
        if (!decision.allowed) {
          return failure(
            decision.reason === 'IN_PAST'
              ? { type: 'APPOINTMENT_IN_PAST' }
              : {
                  type: 'APPOINTMENT_TRANSITION_NOT_ALLOWED',
                  appointmentId: appointment_id,
                }
          );
        }

        let nextStart = row.starts_at;
        let nextDuration = row.duration_minutes;
        if (request.kind === 'PROPOSE_TIME') {
          nextStart = new Date(request.starts_at);
          const refusal = checkAppointmentStart(nextStart, now);
          if (refusal === 'IN_PAST') {
            return failure({ type: 'APPOINTMENT_IN_PAST' });
          }
          if (refusal === 'TOO_FAR') {
            return failure({
              type: 'APPOINTMENT_TOO_FAR',
              horizonDays: APPOINTMENT_CONFIG.HORIZON_DAYS,
            });
          }
          // A move keeps the length unless the caller names a new one.
          nextDuration = request.duration_minutes ?? row.duration_minutes;
        }

        const updated = await tx.appointment.updateMany({
          where: {
            id: appointment_id,
            status: row.status,
            revision: row.revision,
          },
          data: {
            status: decision.next.status,
            proposed_by: decision.next.proposed_by,
            cancelled_by: decision.next.cancelled_by,
            starts_at: nextStart,
            duration_minutes: nextDuration,
            reminder_sent_at: reminderSentAtFor({
              status: decision.next.status,
              startsAt: nextStart,
              now,
              isGuest,
            }),
            ...(decision.next.bumpRevision && { revision: { increment: 1 } }),
          },
        });
        if (updated.count === 0) {
          const stillThere = await tx.appointment.count({
            where: { id: appointment_id },
          });
          return stillThere === 0
            ? notFound
            : failure({
                type: 'APPOINTMENT_STALE',
                appointmentId: appointment_id,
              });
        }

        const after = await load(tx);
        if (!after) {
          return notFound;
        }
        const effects = decision.notify
          ? await collectAppointmentNotifications(
              {
                kind: decision.notify.kind,
                recipient: decision.notify.recipient,
                actorUserId: currentUser.id,
                actorSide: otherSide(decision.notify.recipient),
              },
              after,
              tx
            )
          : [];
        return success({
          appointment: mapAppointmentToDto(after, side, {
            activePairs: await loadActivePairKeys(tx, [after]),
            now,
          }),
          effects,
        });
      }
    );
  } catch (error) {
    return databaseFailure('transitionAppointment_IO', error);
  }
};

/** CONFIRM or DECLINE (the side that did not propose), CANCEL (see `decideAppointmentTransition`). */
export const setAppointmentStatus_IO = ({
  currentUser,
  appointment_id,
  revision,
  action,
  now = new Date(),
}: {
  currentUser: CurrentUser;
  appointment_id: string;
  revision: number;
  action: 'CONFIRM' | 'DECLINE' | 'CANCEL';
  now?: Date;
}): Promise<TransitionResult> =>
  transition_IO({
    currentUser,
    appointment_id,
    revision,
    request: { kind: 'ACTION', action },
    now,
  });

/** The stylist sets another time: the visit is CONFIRMED at it and the client is told (a guest visit is silent). */
export const proposeAppointmentTime_IO = ({
  currentUser,
  appointment_id,
  revision,
  starts_at,
  duration_minutes,
  now = new Date(),
}: {
  currentUser: CurrentUser;
  appointment_id: string;
  revision: number;
  starts_at: string;
  duration_minutes?: number;
  now?: Date;
}): Promise<TransitionResult> =>
  transition_IO({
    currentUser,
    appointment_id,
    revision,
    request: { kind: 'PROPOSE_TIME', starts_at, duration_minutes },
    now,
  });
