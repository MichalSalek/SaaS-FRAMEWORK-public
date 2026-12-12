/**
 * "Add to calendar" link of the appointment mails: a Google Calendar template URL, built from the
 * visit's instant. Test: appointment-calendar-link.test.ts.
 *
 * DECISION: the link carries the title, the time and a fixed sentence, never the client's e-mail,
 * phone or note: it is opened in a calendar the mail's recipient owns, but the URL also passes
 * through mail scanners and link rewriters. The time is a UTC instant (`...Z`), so the visit lands
 * at the right wall-clock time in whatever zone the calendar runs, DST included; it is never a
 * zoneless local time. No `.ics` attachment: the send layer (`SendEmailParams` and the Resend,
 * Mailgun and SMTP adapters) carries no attachments.
 */

/** The visit length when the stored duration is missing or not a positive number. */
export const DEFAULT_CALENDAR_DURATION_MINUTES = 60;

const MS_PER_MINUTE = 60_000;

/** `YYYYMMDDTHHMMSSZ`, the basic ISO 8601 UTC form Google Calendar expects in `dates`. */
export const formatCalendarInstant = (date: Date): string =>
  date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');

/** Minutes from the outbox's string var: a positive whole number, else the default length. */
export const resolveCalendarDuration = (raw: string | undefined): number => {
  const minutes = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(minutes) && minutes > 0
    ? minutes
    : DEFAULT_CALENDAR_DURATION_MINUTES;
};

export const buildGoogleCalendarUrl = (event: {
  title: string;
  details: string;
  startsAt: Date;
  durationMinutes?: number;
}): string => {
  const minutes =
    event.durationMinutes !== undefined && event.durationMinutes > 0
      ? event.durationMinutes
      : DEFAULT_CALENDAR_DURATION_MINUTES;
  const end = new Date(event.startsAt.getTime() + minutes * MS_PER_MINUTE);
  const dates = `${formatCalendarInstant(event.startsAt)}/${formatCalendarInstant(end)}`;
  return (
    'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    `&text=${encodeURIComponent(event.title)}` +
    `&dates=${dates}` +
    `&details=${encodeURIComponent(event.details)}`
  );
};
