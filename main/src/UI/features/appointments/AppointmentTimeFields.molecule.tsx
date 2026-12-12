// UI/features/appointments/AppointmentTimeFields.molecule.tsx
// Day and time of a visit. The time is a big text between "-5 min" and "+5 min", so the thumb of one
// hand can fine-tune a slot (10:00 -> 10:15). Optional length select for the stylist.
//
// DECISION: the day and the time are always READ as text we format ("środa, 9 grudnia", "14:00",
// 24-hour in every language, like the day grid). A native date/time field prints in the browser's
// locale ("02:00 PM", "12/08/2026" on a Polish screen), so it is only the PICKER: a field kept
// off-screen that the text button opens with `showPicker()` (a plain click where that is missing).

import { useId, useRef, type RefObject } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarBlankIcon, MinusIcon, PlusIcon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { SelectAtom } from '../../components/Select/Select.atom';
import { parseYmdKey } from './appointments.zone.helpers';
import {
  MAX_MINUTE_OF_DAY,
  minutesToTimeValue,
  stepMinutes,
  timeValueToMinutes,
} from './appointments.calendar.helpers';
import {
  capitalizeFirst,
  formatDayHeading,
  formatMinutes,
} from './appointments.format.helpers';
import styles from './Appointments.module.css';

/** Opens the native picker of an off-screen date/time field. */
function openPicker(ref: RefObject<HTMLInputElement | null>) {
  const input = ref.current;
  if (input === null) {
    return;
  }
  if (typeof input.showPicker === 'function') {
    try {
      input.showPicker();
      return;
    } catch {
      // Not allowed right now (no user activation, or not focusable): fall through to the click.
    }
  }
  input.focus();
  input.click();
}

export function AppointmentTimeFieldsMolecule({
  dayKey,
  minutes,
  onChange,
  durationMinutes,
  onDurationChange,
  problem,
  heading = false,
}: {
  dayKey: string;
  minutes: number;
  onChange: (next: { dayKey: string; minutes: number }) => void;
  /** Present for the stylist: the length select appears under the time. */
  durationMinutes?: number;
  onDurationChange?: (minutes: number) => void;
  /** Already translated; shown under the time. */
  problem?: string | null;
  /** The day as a large heading line instead of a field (the stylist's slot flow). */
  heading?: boolean;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const dayLabelId = useId();
  const dayButtonId = useId();
  const timeLabelId = useId();
  const timeButtonId = useId();
  const dayPicker = useRef<HTMLInputElement>(null);
  const timePicker = useRef<HTMLInputElement>(null);
  const ymd = parseYmdKey(dayKey);
  const shownMinutes = Math.min(minutes, MAX_MINUTE_OF_DAY);
  const showDuration =
    durationMinutes !== undefined && onDurationChange !== undefined;

  return (
    <div className={styles.timeFields}>
      <div className={styles.timeBlock}>
        <span
          id={dayLabelId}
          className={heading ? 'sr-only' : styles.timeLabel}>
          {t('dayLabel')}
        </span>
        <span className={styles.pickerWrap}>
          <button
            id={dayButtonId}
            type='button'
            className={clsx(
              styles.pickerButton,
              heading ? styles.pickerButtonHeading : styles.pickerButtonDay
            )}
            aria-labelledby={`${dayLabelId} ${dayButtonId}`}
            onClick={() => openPicker(dayPicker)}>
            <span>
              {ymd === null
                ? t('problemInvalid')
                : capitalizeFirst(formatDayHeading(ymd, locale), locale)}
            </span>
            <CalendarBlankIcon size={20} aria-hidden='true' />
          </button>
          <input
            ref={dayPicker}
            className={styles.pickerProxy}
            type='date'
            tabIndex={-1}
            aria-hidden='true'
            value={dayKey}
            onChange={event =>
              onChange({ dayKey: event.target.value, minutes })
            }
          />
        </span>
      </div>
      <div className={styles.timeBlock}>
        <span id={timeLabelId} className={styles.timeLabel}>
          {t('timeLabel')}
        </span>
        <div className={styles.stepper}>
          <ButtonAtom
            variant='outlined'
            size='lg'
            ariaLabel={t('earlier5')}
            icon={<MinusIcon size={20} weight='bold' />}
            disabled={minutes <= 0}
            onClick={() =>
              onChange({ dayKey, minutes: stepMinutes(minutes, -1) })
            }
          />
          <span className={styles.pickerWrap}>
            <button
              id={timeButtonId}
              type='button'
              className={clsx(styles.pickerButton, styles.pickerButtonTime)}
              aria-labelledby={`${timeLabelId} ${timeButtonId}`}
              onClick={() => openPicker(timePicker)}>
              {formatMinutes(shownMinutes)}
            </button>
            <input
              ref={timePicker}
              className={styles.pickerProxy}
              type='time'
              step={300}
              tabIndex={-1}
              aria-hidden='true'
              value={minutesToTimeValue(shownMinutes)}
              onChange={event => {
                const next = timeValueToMinutes(event.target.value);
                if (next !== null) {
                  onChange({ dayKey, minutes: next });
                }
              }}
            />
          </span>
          <ButtonAtom
            variant='outlined'
            size='lg'
            ariaLabel={t('later5')}
            icon={<PlusIcon size={20} weight='bold' />}
            disabled={minutes >= MAX_MINUTE_OF_DAY}
            onClick={() =>
              onChange({ dayKey, minutes: stepMinutes(minutes, 1) })
            }
          />
        </div>
        {problem != null && problem.length > 0 && (
          <p className={styles.problem} role='alert'>
            {problem}
          </p>
        )}
      </div>
      {showDuration && (
        <SelectAtom
          label={t('durationLabel')}
          value={String(durationMinutes)}
          onValueChange={value => onDurationChange(Number(value))}
          options={APPOINTMENT_CONFIG.DURATION_OPTIONS.map(option => ({
            value: String(option),
            label: t('durationMinutes', { minutes: option }),
          }))}
        />
      )}
    </div>
  );
}
