/**
 * The five appointment mails (requested, confirmed, rescheduled, cancelled, reminder): ONE generator, five
 * texts in `email-i18n.*.json` (`appointment-*`). Test: email-template.appointment.test.ts.
 * The client's confirmed, rescheduled and reminder mails also carry an "Add to calendar" link
 * (appointment-calendar-link.ts).
 *
 * DECISION: the outbox stores the start as an ISO instant (`startsAt`), never as text. The readable
 * date and time (`{{when}}`) are made at render time, in the language of the recipient (resolved at
 * the first claim) and in the product clock, so a mail retried a day later, or read by a person who
 * switched language, still names the right moment. Subject and body share the same `when`.
 */

import { I18N_CONFIG, type LocaleType } from '@kernel/domain/i18n/i18n.config';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import {
  renderCtaButton,
  renderHeading,
  renderParagraphs,
  renderPreheader,
  renderSecondaryLink,
} from './email-blocks';
import {
  buildGoogleCalendarUrl,
  resolveCalendarDuration,
} from './appointment-calendar-link';
import { escapeHtml } from './email.utils';
import {
  piece,
  routeHref,
  text,
  type BodyGenerator,
} from './email-template.bodies';
import type { BodyTemplateKey } from './email-template.i18n';

type AppointmentTemplateId = Extract<
  BodyTemplateKey,
  | 'appointment-requested'
  | 'appointment-confirmed'
  | 'appointment-rescheduled'
  | 'appointment-cancelled'
  | 'appointment-reminder'
>;

/**
 * Long date and short time in the product clock (`I18N_CONFIG.timezone`, Europe/Warsaw), the same
 * shape as `formatEmailDateTime` in domain/email (application/ may not import domain/).
 */
const formatWhen = (date: Date, locale: LocaleType): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    // 24-hour clock in every language, the same as the app's calendar (appointments.format.helpers.ts).
    hourCycle: 'h23',
    timeZone: I18N_CONFIG.timezone,
  }).format(date);

/** Adds `when` (long date and short time) when the vars carry a valid `startsAt`. */
export const withAppointmentWhen = (
  vars: Record<string, string>,
  locale: LocaleType
): Record<string, string> => {
  const startsAt = vars['startsAt'];
  if (!startsAt) {
    return vars;
  }
  const date = new Date(startsAt);
  return Number.isNaN(date.getTime())
    ? vars
    : { ...vars, when: formatWhen(date, locale) };
};

const present = (value: string | undefined): boolean =>
  (value?.trim().length ?? 0) > 0;

/** The mails to the client about a visit that stands: they carry "Add to calendar". */
const CALENDAR_TEMPLATES: ReadonlySet<AppointmentTemplateId> = new Set([
  'appointment-confirmed',
  'appointment-rescheduled',
  'appointment-reminder',
]);

const fillPlain = (template: string, vars: Record<string, string>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? '');

/**
 * The calendar link of a mail to the CLIENT (`recipientSide`, written by the notifier; a mail queued
 * without it gets none, because `otherName` would then be the wrong person in the title). The title
 * names the stylist, so it is built from the raw piece and the raw name: the URL is encoded once and
 * the whole href escaped once, never an HTML-escaped name inside a URL.
 */
const calendarLink = (
  id: AppointmentTemplateId,
  vars: Record<string, string>,
  locale: LocaleType
): string => {
  const startsAt = new Date(vars['startsAt'] ?? '');
  if (
    !CALENDAR_TEMPLATES.has(id) ||
    vars['recipientSide'] !== 'CLIENT' ||
    Number.isNaN(startsAt.getTime())
  ) {
    return '';
  }
  const named = present(vars['otherName']);
  const url = buildGoogleCalendarUrl({
    title: fillPlain(
      piece(id, named ? 'calendarTitle' : 'calendarTitleNoName', locale),
      { otherName: vars['otherName']?.trim() ?? '' }
    ),
    details: piece(id, 'calendarDetails', locale),
    startsAt,
    durationMinutes: resolveCalendarDuration(vars['durationMinutes']),
  });
  return renderSecondaryLink(
    escapeHtml(url),
    text(id, 'calendarCta', locale, vars)
  );
};

const appointmentBody =
  (id: AppointmentTemplateId): BodyGenerator =>
  (vars, locale) => {
    // A nameless counterpart gets the neutral sentence (`bodyNoName`), never a blank slot. The
    // requested mail always names the client (the renderer fills a missing `clientName`).
    const nameless =
      id !== 'appointment-requested' && !present(vars['otherName']);
    const details = [
      present(vars['startsAt']) ? text(id, 'whenLine', locale, vars) : '',
      present(vars['durationMinutes'])
        ? text(id, 'durationLine', locale, vars)
        : '',
      present(vars['note']) ? text(id, 'noteLine', locale, vars) : '',
      id === 'appointment-reminder' && present(vars['otherName'])
        ? text(id, 'withLine', locale, vars)
        : '',
    ]
      .filter(line => line.length > 0)
      .join('\n');
    return [
      renderPreheader(text(id, 'preheader', locale, vars)),
      renderHeading(text(id, 'heading', locale, vars)),
      renderParagraphs(
        text(id, nameless ? 'bodyNoName' : 'body', locale, vars)
      ),
      renderParagraphs(details),
      renderCtaButton(
        routeHref(id, 'transactional', vars, {
          path: ROUTES_FRONT.APPOINTMENTS,
        }),
        text(id, 'cta', locale, vars)
      ),
      calendarLink(id, vars, locale),
    ]
      .filter(part => part.length > 0)
      .join('\n');
  };

export const APPOINTMENT_BODY_TEMPLATES: Record<
  AppointmentTemplateId,
  BodyGenerator
> = {
  'appointment-requested': appointmentBody('appointment-requested'),
  'appointment-confirmed': appointmentBody('appointment-confirmed'),
  'appointment-rescheduled': appointmentBody('appointment-rescheduled'),
  'appointment-cancelled': appointmentBody('appointment-cancelled'),
  'appointment-reminder': appointmentBody('appointment-reminder'),
};
