/**
 * The appointment state machine (kernel appointment.policy.ts): every status x proposer x side x
 * action combination against an explicit table of what is allowed, and the transition results (who
 * is told, which revision, which status). The create, horizon, reminder and overlap rules:
 * appointment.policy.helpers.test.ts. Pure: no database, `now` is an argument.
 */
import { describe, expect, it } from 'vitest';
import {
  decideAppointmentTransition,
  otherSide,
  type AppointmentAction,
  type AppointmentSide,
  type AppointmentStatusName,
} from '@kernel/domain/appointment/appointment.policy';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const HOUR = 3_600_000;
const FUTURE = new Date(NOW.getTime() + 72 * HOUR);
const PAST = new Date(NOW.getTime() - HOUR);

const STATUSES: AppointmentStatusName[] = [
  'PENDING',
  'CONFIRMED',
  'DECLINED',
  'CANCELLED',
];
const SIDES: AppointmentSide[] = ['STYLIST', 'CLIENT'];
const ACTIONS: AppointmentAction[] = [
  'CONFIRM',
  'DECLINE',
  'CANCEL',
  'PROPOSE_TIME',
];

/** What a side may do, written out per case (not derived from the policy's own branches). */
const allowedActions = (
  status: AppointmentStatusName,
  proposedBy: AppointmentSide,
  side: AppointmentSide,
  isGuest: boolean
): AppointmentAction[] => {
  if (status === 'DECLINED' || status === 'CANCELLED') {
    return [];
  }
  if (isGuest) {
    return side === 'STYLIST' && status === 'CONFIRMED'
      ? ['CANCEL', 'PROPOSE_TIME']
      : [];
  }
  // The stylist's calendar is authoritative: only she moves a time; the client cannot cancel a
  // CONFIRMED visit, but may withdraw her own PENDING request.
  const moves: AppointmentAction[] = side === 'STYLIST' ? ['PROPOSE_TIME'] : [];
  if (status === 'CONFIRMED') {
    return side === 'STYLIST' ? ['CANCEL', ...moves] : [];
  }
  return side === proposedBy
    ? ['CANCEL', ...moves]
    : ['CONFIRM', 'DECLINE', ...moves];
};

describe('decideAppointmentTransition: status x proposer x side x action', () => {
  for (const isGuest of [false, true]) {
    for (const status of STATUSES) {
      for (const proposedBy of SIDES) {
        for (const side of SIDES) {
          for (const action of ACTIONS) {
            const expected = allowedActions(status, proposedBy, side, isGuest);
            const allowed = expected.includes(action);
            it(`${isGuest ? 'guest ' : ''}${status} (proposed by ${proposedBy}), ${side} ${action}: ${allowed ? 'allowed' : 'refused'}`, () => {
              const decision = decideAppointmentTransition({
                status,
                proposed_by: proposedBy,
                isGuest,
                startsAt: FUTURE,
                now: NOW,
                side,
                action,
              });
              expect(decision.allowed).toBe(allowed);
              if (!decision.allowed) {
                expect(decision.reason).toBe('NOT_ALLOWED');
              }
            });
          }
        }
      }
    }
  }
});

describe('decideAppointmentTransition: results', () => {
  const decide = (
    over: Partial<Parameters<typeof decideAppointmentTransition>[0]>
  ) =>
    decideAppointmentTransition({
      status: 'PENDING',
      proposed_by: 'CLIENT',
      isGuest: false,
      startsAt: FUTURE,
      now: NOW,
      side: 'STYLIST',
      action: 'CONFIRM',
      ...over,
    });

  it('confirm keeps the revision and tells the proposer', () => {
    expect(decide({})).toEqual({
      allowed: true,
      next: {
        status: 'CONFIRMED',
        proposed_by: 'CLIENT',
        cancelled_by: null,
        bumpRevision: false,
      },
      notify: { kind: 'CONFIRMED', recipient: 'CLIENT' },
    });
  });

  it('decline ends the request and tells the proposer', () => {
    expect(decide({ action: 'DECLINE' })).toMatchObject({
      allowed: true,
      next: { status: 'DECLINED', cancelled_by: null, bumpRevision: false },
      notify: { kind: 'DECLINED', recipient: 'CLIENT' },
    });
  });

  it('the proposer withdrawing is a cancel by her side', () => {
    expect(decide({ side: 'CLIENT', action: 'CANCEL' })).toMatchObject({
      allowed: true,
      next: { status: 'CANCELLED', cancelled_by: 'CLIENT' },
      notify: { kind: 'CANCELLED', recipient: 'STYLIST' },
    });
  });

  it('a confirmed visit cancelled by the stylist records her and tells the client', () => {
    expect(
      decide({ status: 'CONFIRMED', side: 'STYLIST', action: 'CANCEL' })
    ).toMatchObject({
      allowed: true,
      next: { status: 'CANCELLED', cancelled_by: 'STYLIST' },
      notify: { kind: 'CANCELLED', recipient: otherSide('STYLIST') },
    });
  });

  it('the client cannot cancel a confirmed visit', () => {
    expect(
      decide({ status: 'CONFIRMED', side: 'CLIENT', action: 'CANCEL' })
    ).toEqual({ allowed: false, reason: 'NOT_ALLOWED' });
  });

  it('the stylist moving a confirmed visit keeps it CONFIRMED, bumps the revision and tells the client', () => {
    expect(
      decide({ status: 'CONFIRMED', side: 'STYLIST', action: 'PROPOSE_TIME' })
    ).toEqual({
      allowed: true,
      next: {
        status: 'CONFIRMED',
        proposed_by: 'STYLIST',
        cancelled_by: null,
        bumpRevision: true,
      },
      notify: { kind: 'RESCHEDULED', recipient: 'CLIENT' },
    });
  });

  it('the stylist picking another time for a client request books it CONFIRMED', () => {
    expect(
      decide({
        status: 'PENDING',
        proposed_by: 'CLIENT',
        side: 'STYLIST',
        action: 'PROPOSE_TIME',
      })
    ).toEqual({
      allowed: true,
      next: {
        status: 'CONFIRMED',
        proposed_by: 'STYLIST',
        cancelled_by: null,
        bumpRevision: true,
      },
      notify: { kind: 'RESCHEDULED', recipient: 'CLIENT' },
    });
  });

  it('the client cannot propose a time, on a request or on a confirmed visit', () => {
    for (const status of ['PENDING', 'CONFIRMED'] as const) {
      expect(
        decide({ status, side: 'CLIENT', action: 'PROPOSE_TIME' })
      ).toEqual({ allowed: false, reason: 'NOT_ALLOWED' });
    }
  });

  it('a guest visit moved by the stylist stays CONFIRMED and tells nobody', () => {
    expect(
      decide({
        status: 'CONFIRMED',
        isGuest: true,
        proposed_by: 'STYLIST',
        action: 'PROPOSE_TIME',
      })
    ).toEqual({
      allowed: true,
      next: {
        status: 'CONFIRMED',
        proposed_by: 'STYLIST',
        cancelled_by: null,
        bumpRevision: true,
      },
      notify: null,
    });
  });

  it('a guest cancel tells nobody', () => {
    expect(
      decide({
        status: 'CONFIRMED',
        isGuest: true,
        proposed_by: 'STYLIST',
        action: 'CANCEL',
      })
    ).toMatchObject({ allowed: true, notify: null });
  });

  it('nothing is allowed once the start has passed', () => {
    for (const action of ACTIONS) {
      for (const side of SIDES) {
        for (const status of ['PENDING', 'CONFIRMED'] as const) {
          expect(decide({ startsAt: PAST, status, side, action })).toEqual({
            allowed: false,
            reason: 'IN_PAST',
          });
        }
      }
    }
    expect(decide({ startsAt: NOW })).toEqual({
      allowed: false,
      reason: 'IN_PAST',
    });
  });

  it('a final status is NOT_ALLOWED even when the start has passed', () => {
    expect(decide({ status: 'CANCELLED', startsAt: PAST })).toEqual({
      allowed: false,
      reason: 'NOT_ALLOWED',
    });
  });
});
