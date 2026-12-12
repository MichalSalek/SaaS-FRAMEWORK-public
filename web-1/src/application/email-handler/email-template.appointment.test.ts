import { describe, expect, it } from 'vitest';
import { I18N_CONFIG } from '@kernel/domain/i18n/i18n.config';
import {
  getEmailPreheader,
  renderEmailTemplate,
} from './email-template.renderer';

const TEMPLATES = [
  ['appointment-requested', 'email.appointment.requested.subject'],
  ['appointment-confirmed', 'email.appointment.confirmed.subject'],
  ['appointment-rescheduled', 'email.appointment.rescheduled.subject'],
  ['appointment-cancelled', 'email.appointment.cancelled.subject'],
  ['appointment-reminder', 'email.appointment.reminder.subject'],
] as const;

const VARS = {
  clientName: 'Ala Kowalska',
  otherName: 'Studio Ewy',
  startsAt: '2027-02-10T13:30:00.000Z', // 14:30 in Warsaw (CET)
  durationMinutes: '90',
  note: 'Manicure <b>hybrydowy</b> & ozdoby',
  appUrl: 'https://nailfolio.app',
  recipientSide: 'CLIENT',
};

/** The wall-clock time: 24-hour in every language, like the app's calendar. */
const clock = (_locale: 'pl' | 'en' | 'de', hour: number, minute: number) =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
const plain = (value: string) => value.replace(/[\u202f\u00a0]/g, ' ');

const render = (
  templateId: string,
  subjectKey: string,
  locale: 'pl' | 'en' | 'de',
  vars: Record<string, string> = VARS
) => renderEmailTemplate(templateId, vars, locale, '', subjectKey);

describe('appointment mails', () => {
  it.each(I18N_CONFIG.locales)(
    'renders all five templates in %s with the date, length, note and one calendar button',
    locale => {
      for (const [id, subjectKey] of TEMPLATES) {
        const { subject, html, text } = render(id, subjectKey, locale);
        expect(plain(subject), id).toContain(clock(locale, 14, 30));
        expect(subject, id).not.toMatch(/\{\{|undefined/);
        expect(html, id).not.toMatch(/\{\{|undefined/);
        expect(plain(text), id).toContain(clock(locale, 14, 30));
        expect(text, id).toContain('90');
        expect(getEmailPreheader(html).length, id).toBeGreaterThan(0);
        expect(html.match(/\/app\/appointments/g)?.length, id).toBeGreaterThan(
          0
        );
        // No em or en dash in copy (subject, body or text).
        expect(`${subject}${text}`, id).not.toMatch(/[–—]/);
      }
    }
  );

  it.each(I18N_CONFIG.locales)(
    'escapes the note and names the sender in %s',
    locale => {
      const { html, subject } = render(
        'appointment-requested',
        'email.appointment.requested.subject',
        locale
      );
      expect(html).toContain(
        'Manicure &lt;b&gt;hybrydowy&lt;/b&gt; &amp; ozdoby'
      );
      expect(html).not.toContain('<b>hybrydowy</b>');
      expect(subject).toContain('Ala Kowalska');
    }
  );

  it.each(I18N_CONFIG.locales)(
    'omits the length and note lines when they are not set in %s',
    locale => {
      const { text } = render(
        'appointment-confirmed',
        'email.appointment.confirmed.subject',
        locale,
        {
          otherName: 'Studio Ewy',
          startsAt: VARS.startsAt,
          appUrl: VARS.appUrl,
        }
      );
      expect(text).not.toContain('90');
      expect(text).not.toMatch(/Notatka|Note:|Notiz/);
      expect(plain(text)).toContain(clock(locale, 14, 30));
    }
  );

  it.each(I18N_CONFIG.locales)(
    'uses the neutral sentence for a nameless counterpart in %s, never a blank slot',
    locale => {
      for (const [id, subjectKey] of TEMPLATES.slice(1, 4)) {
        const { html } = render(id, subjectKey, locale, {
          otherName: '',
          startsAt: VARS.startsAt,
          appUrl: VARS.appUrl,
        });
        expect(html, id).not.toMatch(
          />\s+(potwierdziła|zmieniła|odwołała|confirmed|changed|cancelled|hat)/
        );
        expect(html, id).not.toContain('undefined');
      }
    }
  );

  it.each(I18N_CONFIG.locales)(
    'the rescheduled mail is informational: names the new time and asks for no action in %s',
    locale => {
      const { subject, text, html } = render(
        'appointment-rescheduled',
        'email.appointment.rescheduled.subject',
        locale
      );
      expect(plain(subject)).toContain(clock(locale, 14, 30));
      expect(text).toContain('Studio Ewy');
      expect(`${subject}${text}${getEmailPreheader(html)}`).not.toMatch(
        /propos|zaproponu|vorschl|vorgeschlagen|Potwierdź|Confirm the|Bestätigen Sie/i
      );
    }
  );

  describe('Add to calendar', () => {
    const calendarHref = (html: string): string | null =>
      html
        .match(/href="(https:\/\/calendar\.google\.com\/[^"]+)"/)?.[1]
        ?.replace(/&amp;/g, '&') ?? null;
    const WITH_CALENDAR = TEMPLATES.filter(([id]) =>
      [
        'appointment-confirmed',
        'appointment-rescheduled',
        'appointment-reminder',
      ].includes(id)
    );

    it.each(I18N_CONFIG.locales)(
      'the confirmed, rescheduled and reminder mails carry one link with the stylist in the title in %s',
      locale => {
        const title = {
          pl: 'Wizyta u Studio Ewy',
          en: 'Appointment with Studio Ewy',
          de: 'Termin bei Studio Ewy',
        }[locale];
        for (const [id, subjectKey] of WITH_CALENDAR) {
          const { html, text } = render(id, subjectKey, locale);
          expect(html.match(/calendar\.google\.com/g), id).toHaveLength(1);
          const href = calendarHref(html);
          expect(href, id).not.toBeNull();
          const params = new URL(href ?? '').searchParams;
          expect(params.get('text'), id).toBe(title);
          // 14:30 Warsaw for 90 minutes.
          expect(params.get('dates'), id).toBe(
            '20270210T133000Z/20270210T150000Z'
          );
          expect(text, id).toContain(
            'https://calendar.google.com/calendar/render'
          );
        }
      }
    );

    it.each(I18N_CONFIG.locales)(
      'the link holds no e-mail, phone or note and the label is localized in %s',
      locale => {
        const { html } = render(
          'appointment-confirmed',
          'email.appointment.confirmed.subject',
          locale,
          {
            ...VARS,
            clientEmail: 'ala@example.com',
            clientPhone: '+48 600 100 200',
          }
        );
        const href = decodeURIComponent(calendarHref(html) ?? '');
        expect(href).not.toMatch(/@|\+48|hybrydowy|ozdoby/);
        expect(html).toContain(
          {
            pl: 'Dodaj do kalendarza',
            en: 'Add to calendar',
            de: 'Zum Kalender hinzufügen',
          }[locale]
        );
      }
    );

    it('uses 60 minutes without a stored length and a neutral title without a name', () => {
      const { html } = render(
        'appointment-reminder',
        'email.appointment.reminder.subject',
        'pl',
        {
          startsAt: VARS.startsAt,
          recipientSide: 'CLIENT',
          appUrl: VARS.appUrl,
        }
      );
      const params = new URL(calendarHref(html) ?? '').searchParams;
      expect(params.get('dates')).toBe('20270210T133000Z/20270210T143000Z');
      expect(params.get('text')).toBe('Wizyta u stylistki');
    });

    it('escapes a name with reserved characters once, in the URL and in the attribute', () => {
      const { html } = render(
        'appointment-confirmed',
        'email.appointment.confirmed.subject',
        'pl',
        { ...VARS, otherName: 'Ania & "Kasia" <b>' }
      );
      expect(html).not.toContain('<b>"');
      expect(html).toMatch(/href="https:\/\/calendar\.google\.com[^"]*"/);
      expect(new URL(calendarHref(html) ?? '').searchParams.get('text')).toBe(
        'Wizyta u Ania & "Kasia" <b>'
      );
    });

    it('has no link in the requested and cancelled mails, nor for a stylist or an unmarked recipient', () => {
      for (const [id, subjectKey] of TEMPLATES) {
        if (WITH_CALENDAR.some(([withId]) => withId === id)) {
          continue;
        }
        expect(render(id, subjectKey, 'pl').html, id).not.toContain(
          'calendar.google.com'
        );
      }
      for (const recipientSide of ['STYLIST', '']) {
        const { html } = render(
          'appointment-confirmed',
          'email.appointment.confirmed.subject',
          'pl',
          { ...VARS, recipientSide }
        );
        expect(html).not.toContain('calendar.google.com');
      }
      const { recipientSide: _omitted, ...unmarked } = VARS;
      expect(
        render(
          'appointment-confirmed',
          'email.appointment.confirmed.subject',
          'pl',
          unmarked
        ).html
      ).not.toContain('calendar.google.com');
    });
  });

  it('falls back to the localized noun when the client has no name', () => {
    const pl = render(
      'appointment-requested',
      'email.appointment.requested.subject',
      'pl',
      { ...VARS, clientName: '' }
    );
    expect(pl.subject.startsWith('Klientka prosi o termin wizyty')).toBe(true);
    const de = render(
      'appointment-requested',
      'email.appointment.requested.subject',
      'de',
      { ...VARS, clientName: '' }
    );
    expect(de.subject.startsWith('Eine Kundin bittet um einen Termin')).toBe(
      true
    );
  });

  it('the DE copy addresses the reader with Sie', () => {
    const { text } = render(
      'appointment-requested',
      'email.appointment.requested.subject',
      'de'
    );
    expect(text).toMatch(/Bestätigen Sie|lehnen Sie/);
    expect(text).not.toMatch(/\b(Bestätige|Du|Dein)\b/);
  });

  // Europe/Warsaw switches at 01:00 UTC on 2027-03-28 (02:00 CET becomes 03:00 CEST).
  describe('around the DST changes', () => {
    it.each(I18N_CONFIG.locales)(
      'prints both sides of the spring change at the right local time in %s',
      locale => {
        const subjectAt = (startsAt: string) =>
          plain(
            render(
              'appointment-reminder',
              'email.appointment.reminder.subject',
              locale,
              { ...VARS, startsAt }
            ).subject
          );
        // 00:30 UTC is 01:30 CET; 01:30 UTC is 03:30 CEST (02:xx never exists that night).
        expect(subjectAt('2027-03-28T00:30:00.000Z')).toContain(
          clock(locale, 1, 30)
        );
        expect(subjectAt('2027-03-28T01:30:00.000Z')).toContain(
          clock(locale, 3, 30)
        );
      }
    );

    it.each(I18N_CONFIG.locales)(
      'prints the day after the spring change on CEST wall time (UTC+2) in %s',
      locale => {
        const { subject } = render(
          'appointment-reminder',
          'email.appointment.reminder.subject',
          locale,
          { ...VARS, startsAt: '2027-03-29T07:00:00.000Z' }
        );
        expect(plain(subject)).toContain(clock(locale, 9, 0));
      }
    );

    it.each(I18N_CONFIG.locales)(
      'prints both passes of the autumn change (2027-10-31) in %s',
      locale => {
        const subjectAt = (startsAt: string) =>
          plain(
            render(
              'appointment-reminder',
              'email.appointment.reminder.subject',
              locale,
              { ...VARS, startsAt }
            ).subject
          );
        // 00:30 UTC is 02:30 CEST (first pass); 01:30 UTC is 02:30 CET (second pass).
        expect(subjectAt('2027-10-31T00:30:00.000Z')).toContain(
          clock(locale, 2, 30)
        );
        expect(subjectAt('2027-10-31T02:30:00.000Z')).toContain(
          clock(locale, 3, 30)
        );
      }
    );
  });
});
