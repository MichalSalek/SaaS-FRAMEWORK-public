// UI/features/appointments/appointments.format.helpers.ts
// Display of dates and times, always in the calendar zone and 24-hour in every language.

import { minutesToTimeValue } from './appointments.calendar.helpers';
import {
  CALENDAR_TIME_ZONE,
  type Ymd,
  type YearMonth,
} from './appointments.zone.helpers';

/* ─── Display (Intl, always in the calendar zone) ─── */

type UiLocale = string;

/** `en` uses the 24-hour British format: the salon clock reads the same in every language. */
const intlLocale = (locale: UiLocale): string =>
  locale.startsWith('pl')
    ? 'pl-PL'
    : locale.startsWith('de')
      ? 'de-DE'
      : 'en-GB';

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function cached(
  locale: UiLocale,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(intlLocale(locale), options);
    formatterCache.set(key, formatter);
  }
  return formatter;
}

/** A y/m/d as a Date at UTC noon, so formatting it in UTC never slips to the neighbouring day. */
const noonUtc = (ymd: Ymd): Date =>
  new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day, 12));

export const formatTime = (
  instant: Date | string,
  locale: UiLocale,
  timeZone: string = CALENDAR_TIME_ZONE
): string =>
  cached(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant instanceof Date ? instant : new Date(instant));

/** Wall-clock minutes (a slot, the stepper) as `HH:MM`, 24-hour in every language. */
export const formatMinutes = (minutes: number): string =>
  minutesToTimeValue(minutes);

/** A heading starts with a capital: Intl returns month and weekday names lower-case in Polish. */
export const capitalizeFirst = (text: string, locale: UiLocale): string =>
  text.length === 0
    ? text
    : text.charAt(0).toLocaleUpperCase(intlLocale(locale)) + text.slice(1);

/** "wtorek, 9 grudnia" */
export const formatDayHeading = (ymd: Ymd, locale: UiLocale): string =>
  cached(locale, {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(noonUtc(ymd));

/** "grudzień 2026" */
export const formatMonthTitle = (ym: YearMonth, locale: UiLocale): string =>
  cached(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
    noonUtc({ ...ym, day: 1 })
  );

/** "wt., 9 gru, 10:00" */
export const formatVisitWhen = (
  instant: Date | string,
  locale: UiLocale,
  timeZone: string = CALENDAR_TIME_ZONE
): string =>
  cached(locale, {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant instanceof Date ? instant : new Date(instant));

/** Monday-first short weekday names, "pon." ... "niedz.". */
export function weekdayLabels(locale: UiLocale): string[] {
  // 2024-01-01 is a Monday.
  return Array.from({ length: 7 }, (_, i) =>
    cached(locale, { timeZone: 'UTC', weekday: 'short' }).format(
      new Date(Date.UTC(2024, 0, 1 + i, 12))
    )
  );
}
