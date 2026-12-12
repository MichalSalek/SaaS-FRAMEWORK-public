import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import { PaymentStatusValue } from '@kernel/models/db_models.generated.dto';
import { activityEmailsAllowed_IO } from '@app/email-handler/activity-email-consent';
import { DB_CLIENT } from '@app/db/db.client';
import { isBookingEnabled } from '@app/feature-flags/feature-flags.guard';
import {
  parseOutboxPayload,
  REGISTRATION_WELCOME_RULE,
  type OutboxRow,
} from './email-outbox.policy';
import { clientPairAccessIsCurrent } from '@app/interceptors/salon-pair-access.gateway';

type AccountState = { payment_status: string; pricing_plan: string };

/** The appointment status each appointment mail is still true for. */
const APPOINTMENT_MAIL_STATUS: Readonly<Record<string, string>> = {
  'appointment-requested': 'PENDING',
  'appointment-confirmed': 'CONFIRMED',
  'appointment-rescheduled': 'CONFIRMED',
  'appointment-cancelled': 'CANCELLED',
  'appointment-reminder': 'CONFIRMED',
};

/**
 * Pure verdict on an appointment mail (rule id = template id). It is stale when the appointment is
 * gone, is no longer in the status the mail reports, moved on to another revision (the stylist moved
 * the time after the mail was queued; a rescheduled notice is true only while CONFIRMED at its own
 * revision), or the visit is already over. A cancellation notice is the one that stays true after
 * the start time; every other mail is moot once the visit has begun.
 */
export const isAppointmentMailRelevant = (
  ruleId: string,
  queuedRevision: number,
  appointment: { status: string; revision: number; starts_at: Date } | null,
  now: Date
): boolean => {
  const expected = APPOINTMENT_MAIL_STATUS[ruleId];
  if (!appointment || expected === undefined) {
    return false;
  }
  return (
    appointment.status === expected &&
    appointment.revision === queuedRevision &&
    (ruleId === 'appointment-cancelled' ||
      appointment.starts_at.getTime() > now.getTime())
  );
};

const appointmentMailStillTrue = async (row: OutboxRow): Promise<boolean> => {
  // The flag is cached (60 s), so this adds no query per mail. Switched off, the feature is gone for
  // everyone: a mail queued before the switch is dropped, not sent.
  if (!(await isBookingEnabled())) {
    return false;
  }
  // Same consent switch as session mail: appointment mail is activity mail.
  if (!(await activityEmailsAllowed_IO(row.userId))) {
    return false;
  }
  const vars = parseOutboxPayload(row.outboxPayload)?.vars;
  const appointment = await DB_CLIENT.use.appointment.findFirst({
    where: {
      id: vars?.['appointmentId'] ?? '',
      stylist_account_id: row.accountId,
      client_user_id: { not: null },
    },
    select: {
      status: true,
      revision: true,
      starts_at: true,
      client_user_id: true,
      client_user: { select: { is_active: true } },
      stylist_account: {
        select: {
          account_status: true,
          created_by_user_id: true,
          created_by_user: { select: { is_active: true } },
        },
      },
    },
  });
  if (
    !appointment?.client_user_id ||
    !isAppointmentMailRelevant(
      row.ruleId,
      Number(vars?.['revision']),
      appointment,
      new Date()
    )
  ) {
    return false;
  }
  // The recipient must still be a side of the visit, and both people must be active.
  const recipientIsSide =
    row.userId === appointment.client_user_id ||
    row.userId === appointment.stylist_account.created_by_user_id;
  if (
    !recipientIsSide ||
    appointment.client_user?.is_active !== true ||
    appointment.stylist_account.created_by_user.is_active !== true
  ) {
    return false;
  }
  // A cancellation is still news on a pair that ended; everything else needs the pair.
  if (row.ruleId === 'appointment-cancelled') {
    return true;
  }
  const pair = await DB_CLIENT.use.clientStylistPair.findFirst({
    where: {
      client_user_id: appointment.client_user_id,
      stylist_account_id: row.accountId,
      status: 'ACTIVE',
    },
    select: { salon_origin_account_id: true },
  });
  return Boolean(
    pair &&
    (await clientPairAccessIsCurrent(
      pair,
      appointment.client_user_id,
      row.accountId
    ))
  );
};

/**
 * Is an outbox message still true for the account right now? Checked before every claim, so a
 * mail delayed by a crash or a retry never contradicts the account: a payment-failed or dunning
 * mail after the card went through, an upgrade confirmation after the plan dropped to Free, a
 * downgrade notice after the stylist paid again. A kind without a rule stays relevant.
 */
export const isOutboxMessageRelevant = (
  row: Pick<OutboxRow, 'ruleId' | 'templateId'>,
  account: AccountState | null
): boolean => {
  if (!account) {
    return false;
  }
  if (
    row.ruleId === 'payment-failed' ||
    row.templateId.startsWith('dunning-')
  ) {
    return account.payment_status !== PaymentStatusValue.PAID;
  }
  if (row.templateId === 'upgrade-confirmation') {
    return account.pricing_plan !== PricingPlanValue.FREE;
  }
  if (row.templateId === 'downgrade-notification') {
    return account.pricing_plan === PricingPlanValue.FREE;
  }
  return true;
};

export const loadOutboxRelevance = async (row: OutboxRow): Promise<boolean> => {
  if (row.ruleId === REGISTRATION_WELCOME_RULE) {
    const user = await DB_CLIENT.use.user.findUnique({
      where: { id: row.userId },
      select: { is_active: true },
    });
    return user?.is_active === true;
  }
  if (row.ruleId in APPOINTMENT_MAIL_STATUS) {
    return appointmentMailStillTrue(row);
  }
  if (row.ruleId === 'session-shared') {
    if (!(await activityEmailsAllowed_IO(row.userId))) {
      return false;
    }
    const session = await DB_CLIENT.use.sessionContainer.findFirst({
      where: {
        id: parseOutboxPayload(row.outboxPayload)?.vars.sessionId ?? '',
        stylist_account_id: row.accountId,
        shared_at: { not: null },
      },
      select: { client_account: { select: { created_by_user_id: true } } },
    });
    if (!session) {
      return false;
    }
    const clientUserId = session.client_account.created_by_user_id;
    const pair = await DB_CLIENT.use.clientStylistPair.findFirst({
      where: {
        client_user_id: clientUserId,
        stylist_account_id: row.accountId,
        status: 'ACTIVE',
        stylist_hidden_at: null,
        client_user: { is_active: true },
        stylist_account: {
          account_status: 'ACTIVE',
          created_by_user: { is_active: true },
        },
      },
      select: { id: true, salon_origin_account_id: true },
    });
    return Boolean(
      pair &&
      (await clientPairAccessIsCurrent(pair, clientUserId, row.accountId))
    );
  }
  return isOutboxMessageRelevant(
    row,
    await DB_CLIENT.use.stylistAccount.findUnique({
      where: { account_id: row.accountId },
      select: { payment_status: true, pricing_plan: true },
    })
  );
};
