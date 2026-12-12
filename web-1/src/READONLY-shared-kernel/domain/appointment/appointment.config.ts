/**
 * Visit appointments ("zapisy na wizytę"). The one place for the numbers; the state machine lives in
 * `appointment.policy.ts`.
 */
export const APPOINTMENT_CONFIG = Object.freeze({
  /** Free-text "what is this for" (code points). The column is VARCHAR(300). */
  NOTE_MAX: 300,
  /** Optional label a stylist types for a guest ("Anonimowa klientka" is the UI default). VARCHAR(80). */
  GUEST_NAME_MAX: 80,
  /** Durations a screen may offer, in minutes: 30 to 240 in 15-minute steps. */
  DURATION_OPTIONS: Object.freeze(
    Array.from({ length: 15 }, (_, index) => 30 + index * 15)
  ) as readonly number[],
  /** How far ahead a visit may be booked. */
  HORIZON_DAYS: 365,
  /** Open (PENDING, still in the future) appointments one pair may hold at once. */
  MAX_OPEN_REQUESTS_PER_PAIR: 3,
  /** The reminder goes out this long before the visit. */
  REMINDER_HOURS_BEFORE: 24,
  /** Length assumed for an appointment without `duration_minutes` when looking for overlaps. */
  DEFAULT_OVERLAP_MINUTES: 60,
  /** Widest `from`..`to` window the list answers (days). */
  LIST_RANGE_MAX_DAYS: 62,
  /** Cap of the "awaiting me" list, whatever the range. */
  AWAITING_LIMIT: 50,
  /** Cap of the per-client history (no range given): newest first. */
  CLIENT_HISTORY_LIMIT: 50,
} as const);
