// UI/features/shared/lpScenes/CalendarScene.molecule.tsx
// The stylist's visit calendar as a small picture drawn from the product: a time request from the
// client of the chat scene (same name), an excerpt of one day in half-hour slots, and the reminder
// the client gets the day before. Mirrors the real screens in features/appointments: the request
// card shows name, time, note and the "from the inspiration session" marker (as the app does),
// dates in the app's formats and relative to today (the day panel shows tomorrow, the request is
// for the day after tomorrow), section titles, slot rows and the shared StatusPill, shrunk to the
// scene scale of HeroChatSceneMolecule. One picture for assistive technology.
//
// DECISION: the home page is pure SSG, so "today" is only known in the browser. The server HTML
// and the hydration render use a fixed reference instant; after hydration the dates are recomputed
// once per mount from `new Date()`, in the calendar zone (the salon's day, not the device's). The
// two date nodes carry suppressHydrationWarning: Node's ICU and the browser's can format the same
// instant differently (the status page hit exactly that), and the text is replaced right after
// hydration anyway.

import { BellRingingIcon, PlusIcon } from '@phosphor-icons/react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { StatusPillAtom } from '../../../components/StatusPill/StatusPill.atom';
import { useHydrated } from '../../../hooks/useHydrated';
import {
  capitalizeFirst,
  formatDayHeading,
  formatVisitWhen,
} from '../../appointments/appointments.format.helpers';
import {
  addDays,
  ymdOfInstant,
  zonedTimeToInstant,
} from '../../appointments/appointments.zone.helpers';
import styles from './heroScenes.module.css';

/** Thursday: the server and hydration picture reads "tomorrow" = Friday, "day after" = Saturday. */
const REFERENCE_NOW = new Date('2026-12-10T09:00:00Z');

/** The scene's two dates for `now`: tomorrow's heading and the request at 10:00 the day after. */
function sceneDates(now: Date, locale: string) {
  const tomorrow = addDays(ymdOfInstant(now), 1);
  const requestAt = zonedTimeToInstant({
    ...addDays(tomorrow, 1),
    hour: 10,
    minute: 0,
  });
  return {
    dayTitle: capitalizeFirst(formatDayHeading(tomorrow, locale), locale),
    requestWhen: formatVisitWhen(requestAt, locale),
  };
}

type Visit = {
  time: string;
  name: string;
  length: string;
  note: string;
};

function VisitSlot({ visit, confirmed }: { visit: Visit; confirmed: string }) {
  return (
    <li className={styles.calendarSlot} data-slot=''>
      <span className={styles.calendarTime} data-time='' data-nowrap=''>
        {visit.time}
      </span>
      <span className={styles.calendarVisit}>
        <span className={styles.calendarVisitHead} data-pill-row=''>
          <span className={styles.sceneTitle} data-text=''>
            {visit.name}
          </span>
          <StatusPillAtom
            color='var(--color-success)'
            label={confirmed}
            showDot={false}
            className={styles.calendarPill}
          />
        </span>
        <span className={styles.calendarLength} data-nowrap=''>
          {visit.length}
        </span>
        <span className={styles.sceneMeta}>{visit.note}</span>
      </span>
    </li>
  );
}

export function CalendarSceneMolecule() {
  const t = useTranslations('components.lpScenes');
  const locale = useLocale();
  const hydrated = useHydrated();
  // "Now" is read once per mount: the reference instant until hydration, then the real clock.
  const now = useMemo(
    () => (hydrated ? new Date() : REFERENCE_NOW),
    [hydrated]
  );
  const { dayTitle, requestWhen } = sceneDates(now, locale);
  const confirmed = t('calendar.confirmed');
  return (
    <div
      className={styles.calendarScene}
      data-scene='calendar'
      role='img'
      aria-label={t('calendar.label')}>
      <div className={styles.calendarPanel} aria-hidden='true'>
        <div className={styles.calendarBlock}>
          <span className={styles.calendarTitle}>
            {t('calendar.awaitingTitle')}
          </span>
          <span className={styles.calendarRequest}>
            <span className={styles.calendarRequestText}>
              <span className={styles.sceneTitle}>{t('chat.clientName')}</span>
              <span
                className={styles.calendarWhen}
                data-nowrap=''
                suppressHydrationWarning>
                {requestWhen}
              </span>
              <span className={styles.sceneMeta}>
                {t('calendar.requestNote')}
              </span>
              {/* The app marks a request sent from a shared inspiration session the same way. */}
              <span className={styles.sceneMeta}>
                {t('calendar.requestSession')}
              </span>
            </span>
            {/* Drawn, not buttons: the picture holds nothing to press. All three answers share one
                outlined look, so none out-shouts the section's real (filled) CTA. */}
            <span className={styles.calendarActions}>
              <span className={styles.calendarAction} data-main=''>
                {t('calendar.confirm')}
              </span>
              <span className={styles.calendarAction}>
                {t('calendar.otherTime')}
              </span>
              <span className={styles.calendarAction}>
                {t('calendar.decline')}
              </span>
            </span>
          </span>
        </div>
        <span className={styles.calendarRule} />
        <div className={styles.calendarBlock}>
          <span className={styles.calendarTitle} suppressHydrationWarning>
            {dayTitle}
          </span>
          <ol className={styles.calendarSlots}>
            <VisitSlot
              confirmed={confirmed}
              visit={{
                time: t('calendar.visit1Time'),
                name: t('calendar.visit1Name'),
                length: t('calendar.visit1Length'),
                note: t('calendar.visit1Note'),
              }}
            />
            <li className={styles.calendarSlot} data-slot=''>
              <span className={styles.calendarTime} data-time='' data-nowrap=''>
                {t('calendar.freeTime')}
              </span>
              <span className={styles.calendarFree}>
                <PlusIcon size={18} />
              </span>
            </li>
            <VisitSlot
              confirmed={confirmed}
              visit={{
                time: t('calendar.visit2Time'),
                name: t('calendar.visit2Name'),
                length: t('calendar.visit2Length'),
                note: t('calendar.visit2Note'),
              }}
            />
          </ol>
        </div>
      </div>
      {/* The client's side: the reminder of the day before, hanging over the calendar's edge. */}
      <div
        className={styles.calendarReminder}
        aria-hidden='true'
        data-icon-row='reminder'>
        <span className={styles.calendarReminderIcon}>
          <BellRingingIcon size={20} />
        </span>
        <span className={styles.sessionNoteText}>
          <span className={styles.sceneTitle} data-text=''>
            {t('calendar.reminderTitle')}
          </span>
          <span className={styles.calendarReminderWhen} data-nowrap=''>
            {t('calendar.reminderWhen')}
          </span>
        </span>
      </div>
    </div>
  );
}
