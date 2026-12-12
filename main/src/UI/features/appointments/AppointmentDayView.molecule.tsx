// UI/features/appointments/AppointmentDayView.molecule.tsx
// One day as half-hour slots, 07:00 to 21:00 (wider when a visit lies outside). A free slot is one
// tap from "Zaplanuj wizytę" at that time; a visit opens its actions. A visit is drawn once, at its
// start; the slots it still covers collapse into one "name, until HH:MM" line. On today the earlier
// slots are plain rows (nothing can be booked in the past) and the list opens scrolled to "now".

import { useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CaretLeftIcon, PlusIcon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { TIME } from '@kernel/application/constants.config';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { ButtonAtom } from '../../components/Button/Button.atom';
import {
  AppointmentRowMolecule,
  appointmentDisplayName,
} from './AppointmentRow.molecule';
import { parseYmdKey } from './appointments.zone.helpers';
import {
  DEFAULT_DURATION_MINUTES,
  groupDaySlots,
  type DaySlot,
} from './appointments.calendar.helpers';
import {
  capitalizeFirst,
  formatDayHeading,
  formatMinutes,
  formatTime,
} from './appointments.format.helpers';
import styles from './Appointments.module.css';

export function AppointmentDayViewMolecule({
  dayKey,
  slots,
  /** Slots that start at or before this many minutes are past (today only); null = none are. */
  pastUntilMinutes,
  scrollToMinutes,
  hasVisits,
  onBack,
  onPlanDefault,
  onPickSlot,
  onSelectVisit,
}: {
  dayKey: string;
  slots: readonly DaySlot[];
  pastUntilMinutes: number | null;
  scrollToMinutes: number;
  hasVisits: boolean;
  onBack: () => void;
  onPlanDefault: () => void;
  onPickSlot: (minutes: number) => void;
  onSelectVisit: (appointment: AppointmentDto) => void;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const ymd = parseYmdKey(dayKey);
  const targetRef = useRef<HTMLLIElement | null>(null);
  const targetSlot = slots.reduce<number>(
    (best, slot) => (slot.minutes <= scrollToMinutes ? slot.minutes : best),
    slots[0]?.minutes ?? 0
  );

  useEffect(() => {
    // Context reset on arrival, not a visible jump: instant on purpose.
    targetRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [dayKey]);

  return (
    <section className={styles.dayCard} data-app-section='plain'>
      <header className={styles.dayHead}>
        <ButtonAtom
          variant='ghost'
          size='md'
          icon={<CaretLeftIcon size={18} />}
          onClick={onBack}>
          {t('backToMonth')}
        </ButtonAtom>
        <h2 className={styles.dayTitle} data-app-section-title=''>
          {ymd !== null
            ? capitalizeFirst(formatDayHeading(ymd, locale), locale)
            : dayKey}
        </h2>
        <ButtonAtom variant='outlined' size='md' onClick={onPlanDefault}>
          {t('planVisit')}
        </ButtonAtom>
      </header>
      {!hasVisits && <p className={styles.hint}>{t('dayEmpty')}</p>}
      <ol className={styles.slotList}>
        {groupDaySlots(slots).map(group => {
          const first = group.slots[0];
          if (first === undefined) {
            return null;
          }
          const past =
            pastUntilMinutes !== null && first.minutes <= pastUntilMinutes;
          const holdsTarget = group.slots.some(s => s.minutes === targetSlot);
          const time = formatMinutes(first.minutes);
          const free = !group.covered && first.appointments.length === 0;
          return (
            <li
              key={first.minutes}
              ref={holdsTarget ? targetRef : undefined}
              className={clsx(styles.slot, past && styles.slotPast)}>
              <span className={styles.slotTime}>{time}</span>
              <div className={styles.slotBody}>
                {first.appointments.map(appointment => (
                  <AppointmentRowMolecule
                    key={appointment.id}
                    appointment={appointment}
                    showTime={false}
                    onSelect={onSelectVisit}
                  />
                ))}
                {group.covered &&
                  first.continued.map(appointment => (
                    <span key={appointment.id} className={styles.slotBusy}>
                      {t('slotBusy', {
                        name: appointmentDisplayName(appointment, t),
                        time: formatTime(
                          new Date(
                            new Date(appointment.starts_at).getTime() +
                              (appointment.duration_minutes ??
                                DEFAULT_DURATION_MINUTES) *
                                TIME.MS_PER_MINUTE
                          ),
                          locale
                        ),
                      })}
                    </span>
                  ))}
                {free && !past && (
                  <button
                    type='button'
                    className={styles.slotFree}
                    aria-label={t('slotPlan', { time })}
                    onClick={() => onPickSlot(first.minutes)}>
                    <PlusIcon size={18} aria-hidden='true' />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
