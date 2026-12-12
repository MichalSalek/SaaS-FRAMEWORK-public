// The composer's rules without React: what is sent, and what blocks sending. One copy for the
// stylist's "Zaplanuj wizytę", the client's "Poproś o termin" and the stylist's new-time panel.

import type { APPOINTMENT_DTO_API_V1 } from '@kernel/models/appointment/appointment.dto';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import { composeStartsAt } from './appointments.zone.helpers';
import { DEFAULT_DURATION_MINUTES } from './appointments.calendar.helpers';
import { checkStart } from './appointments.rules.helpers';

type CreateRequest = APPOINTMENT_DTO_API_V1['APPOINTMENT_CREATE']['REQUEST'];
type ProposeRequest =
  APPOINTMENT_DTO_API_V1['APPOINTMENT_PROPOSE_TIME']['REQUEST'];

type ComposerSide = 'STYLIST' | 'CLIENT';

/** Who the stylist books: a connected client, or "Anonimowa klientka" (no counterpart). */
export type ComposerClientChoice =
  { kind: 'guest' } | { kind: 'client'; counterpartId: string };

export interface ComposerValues {
  side: ComposerSide;
  /** `YYYY-MM-DD` in the calendar zone. */
  dayKey: string;
  /** Minutes since the zone's midnight. */
  minutes: number;
  durationMinutes: number;
  note: string;
  /** The stylist's choice of client. */
  client: ComposerClientChoice;
  /** Optional label of a guest visit. */
  guestName: string;
  /** The client's choice of stylist (account id). */
  stylistCounterpartId: string | null;
  sessionId: string | null;
}

export type ComposerProblem =
  'INVALID_TIME' | 'IN_PAST' | 'TOO_FAR' | 'NO_COUNTERPART' | 'NOTE_TOO_LONG';

const codePoints = (value: string): number => Array.from(value).length;

/** What stops the form from being sent; null when it can go. */
export function getComposerProblem(
  values: ComposerValues,
  now: Date
): ComposerProblem | null {
  if (values.side === 'CLIENT' && values.stylistCounterpartId === null) {
    return 'NO_COUNTERPART';
  }
  if (codePoints(values.note.trim()) > APPOINTMENT_CONFIG.NOTE_MAX) {
    return 'NOTE_TOO_LONG';
  }
  const refusal = checkStart(values.dayKey, values.minutes, now);
  if (refusal === 'INVALID') {
    return 'INVALID_TIME';
  }
  return refusal;
}

/**
 * The APPOINTMENT_CREATE body. A guest visit carries no `counterpart_id` (and a name only when the
 * stylist typed one); a client's request never carries a duration (the stylist sets the length when
 * she books another time), and always names her stylist. Empty note and name are left out.
 */
export function buildCreatePayload(
  values: ComposerValues
): CreateRequest | null {
  const startsAt = composeStartsAt(values.dayKey, values.minutes);
  if (startsAt === null) {
    return null;
  }
  const note = values.note.trim();
  const payload: CreateRequest = { starts_at: startsAt };
  if (note.length > 0) {
    payload.note = note;
  }
  if (values.sessionId !== null) {
    payload.session_id = values.sessionId;
  }
  if (values.side === 'CLIENT') {
    if (values.stylistCounterpartId === null) {
      return null;
    }
    payload.counterpart_id = values.stylistCounterpartId;
    return payload;
  }
  payload.duration_minutes = values.durationMinutes;
  if (values.client.kind === 'client') {
    payload.counterpart_id = values.client.counterpartId;
  } else {
    const guestName = values.guestName.trim();
    if (guestName.length > 0) {
      payload.guest_name = guestName;
    }
  }
  return payload;
}

/** The APPOINTMENT_PROPOSE_TIME body (stylist only): the revision the screen saw, the new time and length. */
export function buildProposePayload({
  appointmentId,
  revision,
  dayKey,
  minutes,
  durationMinutes,
}: {
  appointmentId: string;
  revision: number;
  dayKey: string;
  minutes: number;
  durationMinutes: number;
}): ProposeRequest | null {
  const startsAt = composeStartsAt(dayKey, minutes);
  if (startsAt === null) {
    return null;
  }
  return {
    appointment_id: appointmentId,
    revision,
    starts_at: startsAt,
    duration_minutes: durationMinutes,
  };
}

/** The nearest allowed duration to one that is not on the list (a stored 45 min is on it; a stray one is not). */
export const nearestDuration = (minutes: number | null): number => {
  const options = APPOINTMENT_CONFIG.DURATION_OPTIONS;
  const wanted = minutes ?? DEFAULT_DURATION_MINUTES;
  return options.reduce(
    (best, option) =>
      Math.abs(option - wanted) < Math.abs(best - wanted) ? option : best,
    options[0] ?? DEFAULT_DURATION_MINUTES
  );
};

/** Case and diacritics blind match for the client search ("zolc" finds "Żółć"). */
export function matchesSearch(name: string, query: string): boolean {
  const fold = (value: string): string =>
    value
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/ł/g, 'l')
      .replace(/Ł/g, 'L')
      .toLocaleLowerCase();
  const needle = fold(query.trim());
  return needle.length === 0 || fold(name).includes(needle);
}
