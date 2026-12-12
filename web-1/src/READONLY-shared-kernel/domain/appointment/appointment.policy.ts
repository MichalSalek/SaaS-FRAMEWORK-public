import { TIME } from '../../application/constants.config';
import { APPOINTMENT_CONFIG } from './appointment.config';

/**
 * The appointment state machine as pure functions: no database, no clock of their own (`now` is an
 * argument). The operations load a row, ask this file what may happen, then write with a conditional
 * UPDATE (status + revision fence). Test: appointment.policy.test.ts in web-1 (status x side x action).
 *
 * Sides are the roles of the pair, not user ids. A guest appointment (a stylist's own note about a
 * person who is not connected) has only the stylist side.
 */
export type AppointmentSide = 'STYLIST' | 'CLIENT';
export type AppointmentStatusName =
  'PENDING' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED';
export type AppointmentAction =
  'CONFIRM' | 'DECLINE' | 'CANCEL' | 'PROPOSE_TIME';

/** What the other side is told. The notification helper maps these to bells, push and e-mail. */
export type AppointmentNotifyKind =
  'REQUESTED' | 'CONFIRMED' | 'DECLINED' | 'RESCHEDULED' | 'CANCELLED';

export type AppointmentNotifyIntent = {
  kind: AppointmentNotifyKind;
  /** The side that receives it: always the one that did not act. */
  recipient: AppointmentSide;
};

export const otherSide = (side: AppointmentSide): AppointmentSide =>
  side === 'STYLIST' ? 'CLIENT' : 'STYLIST';

/**
 * The reminder is moot when the visit is confirmed less than REMINDER_HOURS_BEFORE ahead: the job
 * would otherwise send "tomorrow" for a visit that is in two hours. Guests and anything not CONFIRMED
 * carry no reminder state (null = may still be reminded once it is confirmed).
 */
export const reminderSentAtFor = ({
  status,
  startsAt,
  now,
  isGuest,
}: {
  status: AppointmentStatusName;
  startsAt: Date;
  now: Date;
  isGuest: boolean;
}): Date | null => {
  if (status !== 'CONFIRMED' || isGuest) {
    return null;
  }
  const msAhead = startsAt.getTime() - now.getTime();
  return msAhead < APPOINTMENT_CONFIG.REMINDER_HOURS_BEFORE * TIME.MS_PER_HOUR
    ? now
    : null;
};

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

export type AppointmentCreateDecision =
  | {
      allowed: true;
      status: 'PENDING' | 'CONFIRMED';
      proposed_by: AppointmentSide;
      /** Null for a guest appointment: nobody to tell. */
      notify: AppointmentNotifyIntent | null;
    }
  | { allowed: false; reason: 'GUEST_NEEDS_STYLIST' };

/**
 * A client asks (PENDING, the stylist answers). A stylist writes a time agreed by phone, so it is
 * CONFIRMED at once and the client is told. A guest is stylist-only and tells no one.
 */
export const decideAppointmentCreate = ({
  side,
  isGuest,
}: {
  side: AppointmentSide;
  isGuest: boolean;
}): AppointmentCreateDecision => {
  if (isGuest) {
    return side === 'STYLIST'
      ? {
          allowed: true,
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
          notify: null,
        }
      : { allowed: false, reason: 'GUEST_NEEDS_STYLIST' };
  }
  return side === 'CLIENT'
    ? {
        allowed: true,
        status: 'PENDING',
        proposed_by: 'CLIENT',
        notify: { kind: 'REQUESTED', recipient: 'STYLIST' },
      }
    : {
        allowed: true,
        status: 'CONFIRMED',
        proposed_by: 'STYLIST',
        notify: { kind: 'CONFIRMED', recipient: 'CLIENT' },
      };
};

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export type AppointmentTransitionInput = {
  status: AppointmentStatusName;
  proposed_by: AppointmentSide;
  /** No connected client: only the stylist side exists. */
  isGuest: boolean;
  startsAt: Date;
  now: Date;
  side: AppointmentSide;
  action: AppointmentAction;
};

export type AppointmentTransitionRefusal = 'NOT_ALLOWED' | 'IN_PAST';

export type AppointmentTransitionDecision =
  | {
      allowed: true;
      next: {
        status: AppointmentStatusName;
        proposed_by: AppointmentSide;
        cancelled_by: AppointmentSide | null;
        /** PROPOSE_TIME (the stylist moving the time) adds one; the other actions keep the revision the caller saw. */
        bumpRevision: boolean;
      };
      /** Null for a guest appointment: nobody to tell. */
      notify: AppointmentNotifyIntent | null;
    }
  | { allowed: false; reason: AppointmentTransitionRefusal };

const refuse = (
  reason: AppointmentTransitionRefusal
): AppointmentTransitionDecision => ({ allowed: false, reason });

/**
 * Who may do what.
 * - PENDING: the side that did NOT propose may CONFIRM or DECLINE; the proposer may CANCEL (withdraw).
 *   With the rules below PENDING only arises from a client request; the generic rule keeps old rows valid.
 * - CONFIRMED: only the stylist may CANCEL.
 * - PENDING or CONFIRMED: only the stylist may PROPOSE_TIME: the visit is CONFIRMED at the new time,
 *   proposed_by = STYLIST, the revision bumps and the client is told. A client gets NOT_ALLOWED.
 * - DECLINED and CANCELLED are final. Nothing is allowed once the start has passed.
 * - Guest: only the stylist. CANCEL and PROPOSE_TIME work (the move stays CONFIRMED) and tell no one;
 *   CONFIRM and DECLINE do not apply.
 * A final status is reported as NOT_ALLOWED before the past check, so a late tap on a cancelled
 * visit says "cannot", not "too late".
 */
export const decideAppointmentTransition = (
  input: AppointmentTransitionInput
): AppointmentTransitionDecision => {
  const { status, proposed_by, isGuest, startsAt, now, side, action } = input;
  if (status === 'DECLINED' || status === 'CANCELLED') {
    return refuse('NOT_ALLOWED');
  }
  if (startsAt.getTime() <= now.getTime()) {
    return refuse('IN_PAST');
  }
  const recipient = otherSide(side);

  if (isGuest) {
    if (side !== 'STYLIST' || status !== 'CONFIRMED') {
      return refuse('NOT_ALLOWED');
    }
    if (action === 'CANCEL') {
      return {
        allowed: true,
        next: {
          status: 'CANCELLED',
          proposed_by,
          cancelled_by: 'STYLIST',
          bumpRevision: false,
        },
        notify: null,
      };
    }
    if (action === 'PROPOSE_TIME') {
      return {
        allowed: true,
        next: {
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
          cancelled_by: null,
          bumpRevision: true,
        },
        notify: null,
      };
    }
    return refuse('NOT_ALLOWED');
  }

  // DECISION: the stylist's calendar is authoritative. Only the STYLIST changes a time (PROPOSE_TIME)
  // and the visit is CONFIRMED at the new time at once, also when it answers a client's PENDING request;
  // the client is only told (RESCHEDULED). The client cannot move a visit or cancel a CONFIRMED one
  // (she asks by chat or phone), but she can still ask (create) and withdraw her own PENDING request.
  // Without this a client click would be needed for something the stylist already set. (owner)
  // Test: web-1/src/test-utils/kernel-policies/appointment.policy.test.ts (status x side x action).
  if (action === 'PROPOSE_TIME') {
    return side === 'STYLIST'
      ? {
          allowed: true,
          next: {
            status: 'CONFIRMED',
            proposed_by: 'STYLIST',
            cancelled_by: null,
            bumpRevision: true,
          },
          notify: { kind: 'RESCHEDULED', recipient },
        }
      : refuse('NOT_ALLOWED');
  }

  if (status === 'PENDING') {
    const isProposer = side === proposed_by;
    if (action === 'CANCEL' && isProposer) {
      return {
        allowed: true,
        next: {
          status: 'CANCELLED',
          proposed_by,
          cancelled_by: side,
          bumpRevision: false,
        },
        notify: { kind: 'CANCELLED', recipient },
      };
    }
    if ((action === 'CONFIRM' || action === 'DECLINE') && !isProposer) {
      return {
        allowed: true,
        next:
          action === 'CONFIRM'
            ? {
                status: 'CONFIRMED',
                proposed_by,
                cancelled_by: null,
                bumpRevision: false,
              }
            : {
                status: 'DECLINED',
                proposed_by,
                cancelled_by: null,
                bumpRevision: false,
              },
        notify: {
          kind: action === 'CONFIRM' ? 'CONFIRMED' : 'DECLINED',
          recipient,
        },
      };
    }
    return refuse('NOT_ALLOWED');
  }

  // CONFIRMED: the client can only look; the stylist cancels.
  if (action === 'CANCEL' && side === 'STYLIST') {
    return {
      allowed: true,
      next: {
        status: 'CANCELLED',
        proposed_by,
        cancelled_by: side,
        bumpRevision: false,
      },
      notify: { kind: 'CANCELLED', recipient },
    };
  }
  return refuse('NOT_ALLOWED');
};

// ---------------------------------------------------------------------------
// Horizon
// ---------------------------------------------------------------------------

export type AppointmentTimeRefusal = 'IN_PAST' | 'TOO_FAR';

/** A new start must be in the future and within HORIZON_DAYS. Null = acceptable. */
export const checkAppointmentStart = (
  startsAt: Date,
  now: Date
): AppointmentTimeRefusal | null => {
  if (startsAt.getTime() <= now.getTime()) {
    return 'IN_PAST';
  }
  if (
    startsAt.getTime() >
    now.getTime() + APPOINTMENT_CONFIG.HORIZON_DAYS * TIME.MS_PER_DAY
  ) {
    return 'TOO_FAR';
  }
  return null;
};

// ---------------------------------------------------------------------------
// Overlap (a warning for the stylist, never a block)
// ---------------------------------------------------------------------------

export type AppointmentInterval = {
  starts_at: Date;
  duration_minutes: number | null;
};

export type OverlapCandidate = AppointmentInterval & {
  id: string;
  status: AppointmentStatusName;
};

const endOf = (interval: AppointmentInterval): number =>
  interval.starts_at.getTime() +
  (interval.duration_minutes ?? APPOINTMENT_CONFIG.DEFAULT_OVERLAP_MINUTES) *
    TIME.MS_PER_MINUTE;

/**
 * The stylist's CONFIRMED visits that overlap `interval`. Half-open [start, end): a visit ending at
 * 10:00 does not overlap one starting at 10:00. A missing duration counts as DEFAULT_OVERLAP_MINUTES.
 * `ignoreId` leaves out the appointment being moved. Pending, declined and cancelled rows never warn.
 */
export const findOverlappingAppointments = <T extends OverlapCandidate>(
  interval: AppointmentInterval,
  existing: readonly T[],
  ignoreId?: string
): T[] => {
  const start = interval.starts_at.getTime();
  const end = endOf(interval);
  return existing.filter(
    other =>
      other.status === 'CONFIRMED' &&
      other.id !== ignoreId &&
      other.starts_at.getTime() < end &&
      endOf(other) > start
  );
};
