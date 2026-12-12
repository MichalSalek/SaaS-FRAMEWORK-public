// UI/features/appointments/appointments.zone.helpers.ts
// Pure calendar maths for the booking screens (no React). Everything is read and written in
// `I18N_CONFIG.timezone`, never in the browser's zone: a stylist travelling or a phone set to
// another zone must still see the salon's wall clock.
//
// DECISION: wall-clock <-> instant conversion goes through Intl (`formatToParts`), not through a
// date library or a fixed UTC offset. A fixed +1/+2 breaks on the two DST nights a year, and the
// browser's `new Date(y, m, d, h)` uses the DEVICE zone. For a local time that does not exist
// (spring forward) the result is the instant after the gap; for one that exists twice (fall back)
// it is the earlier one, the "compatible" rule of Temporal. Test: appointments.helpers.test.ts

import { I18N_CONFIG } from '@kernel/domain/i18n/i18n.config';
import { TIME } from '@kernel/application/constants.config';

export const CALENDAR_TIME_ZONE = I18N_CONFIG.timezone;

/* ─── Calendar dates as plain y/m/d (no zone involved) ─── */

export interface Ymd {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
}

export const pad = (n: number): string => String(n).padStart(2, '0');

export const ymdKey = ({ year, month, day }: Ymd): string =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;

const KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` (the value of a native date input) to parts; null when it is not a real day. */
export function parseYmdKey(key: string): Ymd | null {
  const match = KEY_PATTERN.exec(key);
  if (match === null) {
    return null;
  }
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return check.getUTCFullYear() === parts.year &&
    check.getUTCMonth() === parts.month - 1 &&
    check.getUTCDate() === parts.day
    ? parts
    : null;
}

const fromUtcDate = (date: Date): Ymd => ({
  year: date.getUTCFullYear(),
  month: date.getUTCMonth() + 1,
  day: date.getUTCDate(),
});

export function addDays(ymd: Ymd, days: number): Ymd {
  return fromUtcDate(
    new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days))
  );
}

/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (ymd: Ymd): number =>
  new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();

export interface YearMonth {
  year: number;
  month: number;
}

export function shiftMonth(ym: YearMonth, delta: number): YearMonth {
  const index = ym.year * 12 + (ym.month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/* ─── Zone conversion ─── */

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

interface ZonedParts extends Ymd {
  hour: number;
  minute: number;
}

function getZonedParts(
  instant: Date,
  timeZone: string = CALENDAR_TIME_ZONE
): ZonedParts {
  const values: Record<string, number> = {};
  for (const part of partsFormatter(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values['year'] ?? 1970,
    month: values['month'] ?? 1,
    day: values['day'] ?? 1,
    hour: (values['hour'] ?? 0) % 24,
    minute: values['minute'] ?? 0,
  };
}

/** Zone offset in ms at `ts` (local wall clock read as UTC, minus the instant), minute precision. */
function offsetAt(ts: number, timeZone: string): number {
  const floored = Math.floor(ts / TIME.MS_PER_MINUTE) * TIME.MS_PER_MINUTE;
  const p = getZonedParts(new Date(floored), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - floored;
}

/** The instant at which the zone's wall clock reads `parts`. See the DECISION at the top. */
export function zonedTimeToInstant(
  parts: ZonedParts,
  timeZone: string = CALENDAR_TIME_ZONE
): Date {
  const naive = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute
  );
  const before = offsetAt(naive - TIME.MS_PER_DAY, timeZone);
  const after = offsetAt(naive + TIME.MS_PER_DAY, timeZone);
  const valid = [...new Set([before, after])]
    .map(offset => naive - offset)
    .filter(candidate => naive - offsetAt(candidate, timeZone) === candidate);
  if (valid.length > 0) {
    return new Date(Math.min(...valid));
  }
  // A local time inside the spring-forward gap: the instant after the gap.
  return new Date(naive - before);
}

export const ymdOfInstant = (
  instant: Date,
  timeZone: string = CALENDAR_TIME_ZONE
): Ymd => {
  const { year, month, day } = getZonedParts(instant, timeZone);
  return { year, month, day };
};

export const dayKeyOfInstant = (
  instant: Date | string,
  timeZone: string = CALENDAR_TIME_ZONE
): string =>
  ymdKey(
    ymdOfInstant(
      instant instanceof Date ? instant : new Date(instant),
      timeZone
    )
  );

export const minutesOfDayOf = (
  instant: Date | string,
  timeZone: string = CALENDAR_TIME_ZONE
): number => {
  const p = getZonedParts(
    instant instanceof Date ? instant : new Date(instant),
    timeZone
  );
  return p.hour * 60 + p.minute;
};

export const startOfDayInstant = (
  ymd: Ymd,
  timeZone: string = CALENDAR_TIME_ZONE
): Date => zonedTimeToInstant({ ...ymd, hour: 0, minute: 0 }, timeZone);

/** ISO instant for a day key and minutes since the zone's midnight. */
export function composeStartsAt(
  dayKey: string,
  minutes: number,
  timeZone: string = CALENDAR_TIME_ZONE
): string | null {
  const ymd = parseYmdKey(dayKey);
  if (ymd === null || !Number.isFinite(minutes)) {
    return null;
  }
  return zonedTimeToInstant(
    { ...ymd, hour: Math.floor(minutes / 60), minute: minutes % 60 },
    timeZone
  ).toISOString();
}
