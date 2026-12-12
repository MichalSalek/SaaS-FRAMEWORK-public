import type { Prisma } from '../../prisma/js-client';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { runAfterResponse } from '@app/runtime/run-after-response';
import {
  enqueueEmailOutboxTx,
  kickEmailOutbox,
} from '@app/email-handler/outbox/email-outbox';
import { buildFrontendBaseUrl } from '@app/environment/environment.utils.api';
import { createOrRearmNotification_IO } from '@domain/notifications/operations/notification-write.operations';
import { dispatchPushForNotification_IO } from '@domain/notifications/push/push-dispatch.service';
import { notificationDedupKey } from '@domain/notifications/notification-dedup';
import {
  resolveClientActorName,
  resolveStylistActorName,
} from '@domain/notifications/notification-actor.resolver';
import { NOTIFICATION_TARGETS } from '@domain/notifications/notification-target.resolver';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import type {
  AppointmentNotifyKind,
  AppointmentSide,
} from '@kernel/domain/appointment/appointment.policy';
import { AccountTypeValue } from '@kernel/models/db_models.generated.dto';
import {
  NotificationTypeValue,
  type NotificationType,
} from '@kernel/models/notifications/notifications.dto';
import {
  loadActivePairKeys,
  pairKey,
  type AppointmentRow,
} from './appointment.helper';

/** What happened and who must hear about it. `recipient` is always the side that did NOT act. */
type AppointmentNotifyEvent = {
  kind: AppointmentNotifyKind;
  recipient: AppointmentSide;
  /** The user who acted; the recipient's bell shows her name. */
  actorUserId: string;
  actorSide: AppointmentSide;
};

/**
 * Work that must run AFTER the transaction committed: a push, an e-mail intent that needs no lock, a
 * best-effort counter. Never throws into the request: `scheduleAppointmentEffects` runs each one in
 * `runAfterResponse`.
 */
export type AppointmentPostCommitEffect = () => Promise<unknown>;

/** The signals of one appointment: the five transitions plus the 24 h reminder (written by the sweep). */
type AppointmentSignalKind = AppointmentNotifyKind | 'REMINDER';

const NOTIFICATION_TYPE: Record<AppointmentSignalKind, NotificationType> = {
  REQUESTED: NotificationTypeValue.APPOINTMENT_REQUESTED,
  CONFIRMED: NotificationTypeValue.APPOINTMENT_CONFIRMED,
  DECLINED: NotificationTypeValue.APPOINTMENT_DECLINED,
  RESCHEDULED: NotificationTypeValue.APPOINTMENT_RESCHEDULED,
  CANCELLED: NotificationTypeValue.APPOINTMENT_CANCELLED,
  REMINDER: NotificationTypeValue.APPOINTMENT_REMINDER,
};

/** Only these tell the recipient by e-mail too; declined stays bell and push. */
const EMAIL_TEMPLATE: Partial<Record<AppointmentSignalKind, string>> = {
  REQUESTED: 'appointment-requested',
  CONFIRMED: 'appointment-confirmed',
  RESCHEDULED: 'appointment-rescheduled',
  CANCELLED: 'appointment-cancelled',
  REMINDER: 'appointment-reminder',
};

const EMAIL_SUBJECT_KEY: Record<string, string> = {
  'appointment-requested': 'email.appointment.requested.subject',
  'appointment-confirmed': 'email.appointment.confirmed.subject',
  'appointment-rescheduled': 'email.appointment.rescheduled.subject',
  'appointment-cancelled': 'email.appointment.cancelled.subject',
  'appointment-reminder': 'email.appointment.reminder.subject',
};

// DECISION: see schema.prisma [pair-hidden-at]. A hidden conversation is a MUTE on that side: it
// gets no bell, push or mail for a REQUESTED, CONFIRMED or DECLINED visit, and the other side learns
// nothing. RESCHEDULED, CANCELLED and REMINDER still reach her, with ONE exception (owner decision):
// a stylist who muted the client never heard of her REQUEST, so she is not told either when the
// client withdraws it (`isClientWithdrawal`). The client has no action on a CONFIRMED visit (only the
// stylist moves or cancels it), so a changed time or a revoked visit must never go unseen by her, and
// a CANCELLED notice to the stylist can only be the withdrawal of a PENDING request (the policy lets
// the client cancel nothing else). A CANCELLED notice also outlives the pair (it needs only two
// active people), so a revoke never leaves the other person expecting a visit that is gone.
// Test: appointment-notify.signals.test.ts.
const MUTED_WHEN_HIDDEN: ReadonlySet<AppointmentSignalKind> = new Set([
  'REQUESTED',
  'CONFIRMED',
  'DECLINED',
]);

// The client's own CANCEL (`decideAppointmentTransition`: only the proposer of a PENDING request may
// withdraw; a CONFIRMED visit is cancelled by the stylist alone) is the only CANCELLED signal whose
// recipient is the STYLIST. A stylist-cancelled CONFIRMED visit goes to the client and is never muted.
const isClientWithdrawal = (signal: {
  kind: AppointmentSignalKind;
  recipient: AppointmentSide;
}): boolean => signal.kind === 'CANCELLED' && signal.recipient === 'STYLIST';

/**
 * Bell row and e-mail intent of ONE signal, written through `tx` (the caller's transaction). Returns
 * the post-commit effects (push, outbox kick); nothing is sent before the commit. Silent (empty)
 * for a guest appointment, for a deactivated or soft-deleted person on either side, for a pair that
 * is not ACTIVE and current (except CANCELLED, which only needs both people active), and for a
 * recipient who muted the pair (see MUTED_WHEN_HIDDEN; includes a client's withdrawal toward a muting stylist).
 *
 * `recipient` is the side that hears; the "name" of the bell is the OTHER person.
 * Dedup: one bell and one e-mail per (type, appointment, revision). A retry or a second sweep lands
 * on the same keys and writes nothing new, so no second push or mail follows (`created: false`,
 * `enqueue` returns null).
 */
export const writeAppointmentSignal = async (
  tx: Prisma.TransactionClient,
  appointment: AppointmentRow,
  signal: {
    kind: AppointmentSignalKind;
    recipient: AppointmentSide;
    now?: Date;
  }
): Promise<AppointmentPostCommitEffect[]> => {
  if (appointment.client_user_id === null) {
    return [];
  }
  const clientUserId = appointment.client_user_id;
  if (signal.kind !== 'CANCELLED') {
    const activePairs = await loadActivePairKeys(tx, [appointment]);
    if (
      !activePairs.has(pairKey(appointment.stylist_account_id, clientUserId))
    ) {
      return [];
    }
  }
  const parties = await tx.appointment.findUnique({
    where: { id: appointment.id },
    select: {
      client_user: { select: { name: true, is_active: true } },
      stylist_account: {
        select: {
          display_name: true,
          business_name: true,
          created_by_user_id: true,
          created_by_user: { select: { name: true, is_active: true } },
        },
      },
    },
  });
  if (
    !parties?.client_user ||
    parties.client_user.is_active !== true ||
    parties.stylist_account.created_by_user.is_active !== true
  ) {
    return [];
  }
  if (MUTED_WHEN_HIDDEN.has(signal.kind) || isClientWithdrawal(signal)) {
    const hidden = await tx.clientStylistPair.findUnique({
      where: {
        client_user_id_stylist_account_id: {
          client_user_id: clientUserId,
          stylist_account_id: appointment.stylist_account_id,
        },
      },
      select: { client_hidden_at: true, stylist_hidden_at: true },
    });
    const mutedAt =
      signal.recipient === 'CLIENT'
        ? hidden?.client_hidden_at
        : hidden?.stylist_hidden_at;
    if (mutedAt) {
      return [];
    }
  }
  const stylistUserId = parties.stylist_account.created_by_user_id;
  const stylistName = resolveStylistActorName(parties.stylist_account);
  const clientName = resolveClientActorName(parties.client_user.name);

  const recipientIsClient = signal.recipient === 'CLIENT';
  const recipientUserId = recipientIsClient ? clientUserId : stylistUserId;
  const otherUserId = recipientIsClient ? stylistUserId : clientUserId;
  const otherName = recipientIsClient ? stylistName : clientName;
  const type = NOTIFICATION_TYPE[signal.kind];
  const now = signal.now ?? new Date();

  const bell = await createOrRearmNotification_IO(
    {
      userId: recipientUserId,
      recipientRole: recipientIsClient
        ? AccountTypeValue.CLIENT
        : AccountTypeValue.STYLIST,
      type,
      dedupKey: notificationDedupKey(
        type,
        appointment.id,
        String(appointment.revision)
      ),
      actorUserId: otherUserId,
      actorName: otherName,
      targetPath: NOTIFICATION_TARGETS.appointment(),
      rearm: false,
    },
    tx
  );
  if (!bell.success) {
    throw new Error('Could not store the appointment notification');
  }
  const effects: AppointmentPostCommitEffect[] = [];
  if (bell.data.created) {
    const row = bell.data.notification;
    effects.push(() =>
      dispatchPushForNotification_IO({
        userId: recipientUserId,
        notification: row,
      })
    );
  }

  // The reminder mail goes to the client only; the stylist's calendar is her reminder (bell only).
  const templateId =
    signal.kind === 'REMINDER' && !recipientIsClient
      ? undefined
      : EMAIL_TEMPLATE[signal.kind];
  if (templateId) {
    const mailId = await enqueueEmailOutboxTx(
      tx,
      {
        userId: recipientUserId,
        accountId: appointment.stylist_account_id,
        ruleId: templateId,
        occurrence: `${appointment.id}:${appointment.revision}`,
        templateId,
        subjectKey: EMAIL_SUBJECT_KEY[templateId] ?? '',
        infoEvent: APP_EVENTS.INFO.EMAIL.EMAIL_APPOINTMENT_NOTIFICATION_SENT,
        // The start stays an instant: the mail renders the date at send time, in the recipient's
        // language. `clientName` (requested mail) and `otherName` take the renderer's fallbacks.
        vars: {
          appointmentId: appointment.id,
          revision: String(appointment.revision),
          startsAt: appointment.starts_at.toISOString(),
          ...(appointment.duration_minutes !== null && {
            durationMinutes: String(appointment.duration_minutes),
          }),
          ...(appointment.note && { note: appointment.note }),
          otherName: otherName ?? '',
          // The mail adds "Add to calendar" for the client only (see email-template.appointment.ts).
          recipientSide: signal.recipient,
          clientName: clientName ?? '',
          appUrl: buildFrontendBaseUrl(),
        },
      },
      now
    );
    if (mailId) {
      effects.push(kickEmailOutbox([mailId]));
    }
  }
  return effects;
};

// DECISION: this is the single seam of the notification feature. Every appointment write calls it
// INSIDE its transaction after the row is stored, with the kind and the recipient side the state
// machine decided (REQUESTED, CONFIRMED (also a stylist-created visit), DECLINED, RESCHEDULED,
// CANCELLED). The in-app bell and the e-mail intent are written here through `tx` (a rolled-back
// write leaves neither) and push / the outbox kick are returned as post-commit effects, the pattern
// of session-container.expiry-reminder.ts. A guest appointment has no recipient: nothing is ever
// emitted for it, whatever the caller passes. Routing table (who gets what) is decided by the
// state machine (`decideAppointmentTransition`); here only the delivery.
// Test: appointment-notify.helper.test.ts.
export const collectAppointmentNotifications = (
  event: AppointmentNotifyEvent,
  appointment: AppointmentRow,
  tx: Prisma.TransactionClient
): Promise<AppointmentPostCommitEffect[]> =>
  writeAppointmentSignal(tx, appointment, {
    kind: event.kind,
    recipient: event.recipient,
  });

/** Runs the collected effects once the response is out. A failing effect never fails the request. */
export const scheduleAppointmentEffects = (
  effects: readonly AppointmentPostCommitEffect[]
): void => {
  for (const effect of effects) {
    runAfterResponse(async () => {
      try {
        await effect();
      } catch (error) {
        // The booking is already saved: report the failed notification, never fail the request.
        reportIssueBackend({
          namespace: 'APPOINTMENT_POST_COMMIT_EFFECT',
          message: 'An appointment post-commit effect failed',
          payload: {
            error: error instanceof Error ? error.message : String(error),
          },
          mode: 'error',
        });
      }
    });
  }
};
