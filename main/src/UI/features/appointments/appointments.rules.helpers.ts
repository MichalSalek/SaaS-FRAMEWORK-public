// UI/features/appointments/appointments.rules.helpers.ts
// What the screens ask the kernel rules: is this start allowed, what does it overlap, what may the
// caller do with a visit. The decisions live in the kernel policy; these are thin adapters over the
// wire shapes of the screens.

import {
  checkAppointmentStart,
  decideAppointmentTransition,
  findOverlappingAppointments,
  type AppointmentAction,
  type AppointmentTimeRefusal,
} from '@kernel/domain/appointment/appointment.policy';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { composeStartsAt } from './appointments.zone.helpers';

/* ─── Rules the screens ask ─── */

export function checkStart(
  dayKey: string,
  minutes: number,
  now: Date
): AppointmentTimeRefusal | 'INVALID' | null {
  const iso = composeStartsAt(dayKey, minutes);
  if (iso === null) {
    return 'INVALID';
  }
  return checkAppointmentStart(new Date(iso), now);
}

/** CONFIRMED visits that overlap the candidate time (kernel rule; pending and cancelled never warn). */
export function findOverlaps(
  startsAtIso: string,
  durationMinutes: number | null,
  appointments: readonly AppointmentDto[],
  ignoreId?: string
): AppointmentDto[] {
  const candidates = appointments.map(a => ({
    ...a,
    starts_at: new Date(a.starts_at),
    duration_minutes: a.duration_minutes,
  }));
  const found = findOverlappingAppointments(
    { starts_at: new Date(startsAtIso), duration_minutes: durationMinutes },
    candidates,
    ignoreId
  );
  const ids = new Set(found.map(f => f.id));
  return appointments.filter(a => ids.has(a.id));
}

interface AppointmentActions {
  confirm: boolean;
  decline: boolean;
  cancel: boolean;
  /** Set another time (stylist only): the visit is CONFIRMED at it and the client is told. */
  propose: boolean;
}

/**
 * What the caller may do with a visit, straight from the kernel state machine. When the pair is no
 * longer ACTIVE (the contract's `pair_active`), the backend still lets a side DECLINE and CANCEL
 * where the rules give it that action, to close the visit; CONFIRM and PROPOSE_TIME need an active pair.
 */
export function getAppointmentActions(
  appointment: AppointmentDto,
  now: Date
): AppointmentActions {
  const allowed = (action: AppointmentAction): boolean =>
    decideAppointmentTransition({
      status: appointment.status,
      proposed_by: appointment.proposed_by,
      isGuest: appointment.is_guest,
      startsAt: new Date(appointment.starts_at),
      now,
      side: appointment.my_side,
      action,
    }).allowed;
  const pairOpen = appointment.is_guest || appointment.pair_active;
  return {
    confirm: pairOpen && allowed('CONFIRM'),
    decline: allowed('DECLINE'),
    cancel: allowed('CANCEL'),
    propose: pairOpen && allowed('PROPOSE_TIME'),
  };
}
