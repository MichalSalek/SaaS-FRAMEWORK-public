// UI/features/appointments/appointments.calendar.helpers.ts
// The calendar structures of the booking screens: the Monday-first month grid, grouping visits by the
// salon's day, the half-hour slots of a day and the 5-minute time stepping. Pure, no React.

import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import {
  CALENDAR_TIME_ZONE,
  addDays,
  dayKeyOfInstant,
  minutesOfDayOf,
  pad,
  startOfDayInstant,
  weekdayOf,
  ymdKey,
  ymdOfInstant,
  type Ymd,
  type YearMonth,
} from './appointments.zone.helpers';

/** Time grid of the day view. */
const SLOT_MINUTES = 30;
export const DAY_START_MINUTES = 7 * 60;
/** Exclusive end of the default grid: the last slot starts at 20:30. */
const DAY_END_MINUTES = 21 * 60;
/** The composer's time stepper. */
const STEP_MINUTES = 5;
export const MAX_MINUTE_OF_DAY = 24 * 60 - STEP_MINUTES;
const DEFAULT_REQUEST_MINUTES = 10 * 60;
export const DEFAULT_DURATION_MINUTES = 60;

/* ─── Month grid ─── */

interface MonthCell {
  key: string;
  ymd: Ymd;
  inMonth: boolean;
}

/** Weeks of a month, Monday first (the calendar of Poland and Germany). 4 to 6 rows of 7. */
export function buildMonthGrid(ym: YearMonth): MonthCell[][] {
  const first: Ymd = { year: ym.year, month: ym.month, day: 1 };
  const lead = (weekdayOf(first) + 6) % 7;
  const daysInMonth = new Date(Date.UTC(ym.year, ym.month, 0)).getUTCDate();
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  const start = addDays(first, -lead);
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, dayIndex) => {
      const ymd = addDays(start, week * 7 + dayIndex);
      return {
        key: ymdKey(ymd),
        ymd,
        inMonth: ymd.month === ym.month && ymd.year === ym.year,
      };
    })
  );
}

/**
 * The `from`..`to` window (`to` exclusive) covering every cell of the grid. At most 42 days, inside
 * the backend's 62-day limit.
 */
export function monthGridRange(
  grid: readonly (readonly MonthCell[])[],
  timeZone: string = CALENDAR_TIME_ZONE
): { from: string; to: string } {
  const firstCell = grid[0]?.[0];
  const lastRow = grid[grid.length - 1];
  const lastCell = lastRow?.[lastRow.length - 1];
  if (firstCell === undefined || lastCell === undefined) {
    throw new Error('Empty month grid');
  }
  return {
    from: startOfDayInstant(firstCell.ymd, timeZone).toISOString(),
    to: startOfDayInstant(addDays(lastCell.ymd, 1), timeZone).toISOString(),
  };
}

/** One day in the zone: `from` inclusive, `to` exclusive (the next midnight, 23 or 25 h on DST days). */
export function dayRange(
  ymd: Ymd,
  timeZone: string = CALENDAR_TIME_ZONE
): { from: string; to: string } {
  return {
    from: startOfDayInstant(ymd, timeZone).toISOString(),
    to: startOfDayInstant(addDays(ymd, 1), timeZone).toISOString(),
  };
}

/* ─── Grouping and counting ─── */

export const isActiveStatus = (status: AppointmentDto['status']): boolean =>
  status === 'CONFIRMED' || status === 'PENDING';

const byStart = (a: AppointmentDto, b: AppointmentDto): number =>
  a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id);

/** Appointments (any status) grouped by the zone's calendar day of their start, each day sorted. */
export function groupAppointmentsByDay(
  appointments: readonly AppointmentDto[],
  timeZone: string = CALENDAR_TIME_ZONE
): Map<string, AppointmentDto[]> {
  const groups = new Map<string, AppointmentDto[]>();
  for (const appointment of [...appointments].sort(byStart)) {
    const key = dayKeyOfInstant(appointment.starts_at, timeZone);
    const bucket = groups.get(key);
    if (bucket === undefined) {
      groups.set(key, [appointment]);
    } else {
      bucket.push(appointment);
    }
  }
  return groups;
}

interface DayCounts {
  confirmed: number;
  pending: number;
  total: number;
}

/** Only CONFIRMED and PENDING count: a cancelled or declined visit is not on the calendar. */
export function countDay(appointments: readonly AppointmentDto[]): DayCounts {
  let confirmed = 0;
  let pending = 0;
  for (const appointment of appointments) {
    if (appointment.status === 'CONFIRMED') {
      confirmed += 1;
    } else if (appointment.status === 'PENDING') {
      pending += 1;
    }
  }
  return { confirmed, pending, total: confirmed + pending };
}

/* ─── Day slots ─── */

export interface DaySlot {
  /** Minutes since the zone's midnight; a multiple of SLOT_MINUTES. */
  minutes: number;
  /** Active visits that start in this slot. */
  appointments: AppointmentDto[];
  /** Active visits that started earlier and are still running at the slot's start. */
  continued: AppointmentDto[];
}

const durationOf = (appointment: AppointmentDto): number =>
  appointment.duration_minutes ?? DEFAULT_DURATION_MINUTES;

/**
 * Half-hour slots of one day, 07:00 to 21:00 by default. A visit outside that window widens the grid
 * (a 06:30 or a 21:30 visit must not vanish). Only CONFIRMED and PENDING visits are listed.
 */
export function buildDaySlots(
  dayAppointments: readonly AppointmentDto[],
  timeZone: string = CALENDAR_TIME_ZONE
): DaySlot[] {
  const active = dayAppointments.filter(a => isActiveStatus(a.status));
  const starts = active.map(a => ({
    appointment: a,
    minutes: minutesOfDayOf(a.starts_at, timeZone),
  }));
  const floor = (m: number): number =>
    Math.floor(m / SLOT_MINUTES) * SLOT_MINUTES;
  let first = DAY_START_MINUTES;
  let last = DAY_END_MINUTES - SLOT_MINUTES;
  for (const { minutes } of starts) {
    first = Math.min(first, floor(minutes));
    last = Math.max(last, floor(minutes));
  }
  const slots: DaySlot[] = [];
  for (let minutes = first; minutes <= last; minutes += SLOT_MINUTES) {
    const here = starts.filter(s => floor(s.minutes) === minutes);
    slots.push({
      minutes,
      appointments: here.map(s => s.appointment),
      continued: starts
        .filter(
          s =>
            floor(s.minutes) < minutes &&
            s.minutes + durationOf(s.appointment) > minutes
        )
        .map(s => s.appointment),
    });
  }
  return slots;
}

/**
 * One row of the day list: a slot of its own, or a run of consecutive slots that no visit starts in
 * and the same earlier visits still cover (`continued`). A run is drawn once, so a long visit reads
 * "name, until HH:MM" one time instead of once per half hour.
 */
interface DaySlotGroup {
  slots: DaySlot[];
  /** True for a run of slots that only continue earlier visits (nothing starts, nothing is bookable). */
  covered: boolean;
}

const coveredKey = (slot: DaySlot): string =>
  slot.continued.map(a => a.id).join('|');

export function groupDaySlots(slots: readonly DaySlot[]): DaySlotGroup[] {
  const groups: DaySlotGroup[] = [];
  for (const slot of slots) {
    const covered = slot.appointments.length === 0 && slot.continued.length > 0;
    const previous = groups.at(-1);
    const lastSlot = previous?.slots.at(-1);
    if (
      covered &&
      previous?.covered === true &&
      lastSlot !== undefined &&
      coveredKey(lastSlot) === coveredKey(slot)
    ) {
      previous.slots.push(slot);
    } else {
      groups.push({ slots: [slot], covered });
    }
  }
  return groups;
}

/** The slot to scroll to: the one containing `nowMinutes`, clamped into the grid. */
export function slotIndexForMinutes(
  slots: readonly DaySlot[],
  minutes: number
): number {
  const first = slots[0];
  if (first === undefined) {
    return 0;
  }
  const index = Math.floor((minutes - first.minutes) / SLOT_MINUTES);
  return Math.min(Math.max(index, 0), slots.length - 1);
}

/* ─── Time stepping ─── */

/** Rounds up to the next step, so a time taken from "now" lands on the 5-minute grid. */
export const snapUp = (minutes: number): number =>
  Math.min(Math.ceil(minutes / STEP_MINUTES) * STEP_MINUTES, MAX_MINUTE_OF_DAY);

/** Moves by whole steps inside the day (00:00 to 23:55); it never wraps into another date. */
export function stepMinutes(
  minutes: number,
  direction: 1 | -1,
  step: number = STEP_MINUTES
): number {
  const base =
    direction === 1 ? Math.floor(minutes / step) : Math.ceil(minutes / step);
  return Math.min(Math.max((base + direction) * step, 0), MAX_MINUTE_OF_DAY);
}

/** `HH:MM` for a native time input. */
export const minutesToTimeValue = (minutes: number): string =>
  `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** Minutes from a native time input value; null while the field is incomplete. */
export function timeValueToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** Where a new request or a conversation-started visit opens: tomorrow, 10:00 (zone calendar). */
export function defaultRequestStart(
  now: Date,
  timeZone: string = CALENDAR_TIME_ZONE
): { dayKey: string; minutes: number } {
  return {
    dayKey: ymdKey(addDays(ymdOfInstant(now, timeZone), 1)),
    minutes: DEFAULT_REQUEST_MINUTES,
  };
}
