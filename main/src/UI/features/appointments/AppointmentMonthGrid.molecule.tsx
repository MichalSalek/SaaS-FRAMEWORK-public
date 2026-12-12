// UI/features/appointments/AppointmentMonthGrid.molecule.tsx
// The stylist's month: previous / next month and "Dziś", a Monday-first grid, and on every day the
// number of visits (CONFIRMED and PENDING) with a warning dot while one of them still waits for an
// answer. Today has a full ring, the open day is inverted ink.
//
// Keyboard (the ARIA grid pattern): one tab stop, arrows move by a day or a week, Home and End jump
// to the ends of the week, Enter or Space opens the day. The month buttons stay the way to change month.

import { useRef, useState, type KeyboardEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import clsx from 'clsx';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { type YearMonth } from './appointments.zone.helpers';
import { buildMonthGrid, countDay } from './appointments.calendar.helpers';
import {
  capitalizeFirst,
  formatDayHeading,
  formatMonthTitle,
  weekdayLabels,
} from './appointments.format.helpers';
import styles from './Appointments.module.css';

export function AppointmentMonthGridMolecule({
  month,
  todayKey,
  selectedKey,
  byDay,
  isLoading,
  onPrev,
  onNext,
  onToday,
  onSelectDay,
}: {
  month: YearMonth;
  todayKey: string;
  selectedKey: string | null;
  byDay: ReadonlyMap<string, readonly AppointmentDto[]>;
  isLoading: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onSelectDay: (key: string) => void;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const grid = buildMonthGrid(month);
  const weekdays = weekdayLabels(locale);
  const cells = grid.flat();
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // The tab stop: the last day the arrows reached, else the open day, else today, else the 1st.
  const tabKey =
    [focusKey, selectedKey, todayKey].find(
      key => key !== null && cells.some(cell => cell.key === key)
    ) ??
    cells.find(cell => cell.inMonth)?.key ??
    null;

  const onGridKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const from = cells.findIndex(cell => cell.key === tabKey);
    if (from === -1) {
      return;
    }
    const weekStart = from - (from % 7);
    let to: number | null = null;
    if (event.key === 'ArrowRight') {
      to = from + 1;
    } else if (event.key === 'ArrowLeft') {
      to = from - 1;
    } else if (event.key === 'ArrowDown') {
      to = from + 7;
    } else if (event.key === 'ArrowUp') {
      to = from - 7;
    } else if (event.key === 'Home') {
      to = weekStart;
    } else if (event.key === 'End') {
      to = weekStart + 6;
    }
    const target = to === null ? undefined : cells[to];
    if (to === null) {
      return;
    }
    event.preventDefault();
    if (target !== undefined) {
      setFocusKey(target.key);
      buttonRefs.current.get(target.key)?.focus();
    }
  };

  return (
    <section
      className={styles.monthCard}
      data-app-section='plain'
      aria-busy={isLoading}>
      <header className={styles.monthHead}>
        <ButtonAtom
          variant='ghost'
          size='md'
          ariaLabel={t('prevMonth')}
          icon={<CaretLeftIcon size={20} />}
          onClick={onPrev}
        />
        <h2 className={styles.monthTitle} data-app-section-title=''>
          {capitalizeFirst(formatMonthTitle(month, locale), locale)}
        </h2>
        <ButtonAtom
          variant='ghost'
          size='md'
          ariaLabel={t('nextMonth')}
          icon={<CaretRightIcon size={20} />}
          onClick={onNext}
        />
        <ButtonAtom variant='outlined' size='md' onClick={onToday}>
          {t('today')}
        </ButtonAtom>
      </header>
      <div className={styles.weekdays} aria-hidden='true'>
        {weekdays.map(label => (
          <span key={label} className={styles.weekday}>
            {label}
          </span>
        ))}
      </div>
      <div
        className={styles.monthGrid}
        role='grid'
        aria-label={formatMonthTitle(month, locale)}>
        {grid.map(week => (
          <div key={week[0]?.key} className={styles.weekRow} role='row'>
            {week.map(cell => {
              const counts = countDay(byDay.get(cell.key) ?? []);
              const date = formatDayHeading(cell.ymd, locale);
              return (
                <div key={cell.key} role='gridcell' className={styles.dayCell}>
                  <button
                    ref={node => {
                      if (node === null) {
                        buttonRefs.current.delete(cell.key);
                      } else {
                        buttonRefs.current.set(cell.key, node);
                      }
                    }}
                    type='button'
                    tabIndex={cell.key === tabKey ? 0 : -1}
                    className={clsx(
                      styles.dayButton,
                      !cell.inMonth && styles.dayOutside,
                      cell.key === todayKey && styles.dayToday,
                      cell.key === selectedKey && styles.daySelected
                    )}
                    aria-label={t('dayCell', { date, count: counts.total })}
                    aria-current={cell.key === todayKey ? 'date' : undefined}
                    onKeyDown={onGridKeyDown}
                    onFocus={() => setFocusKey(cell.key)}
                    onClick={() => onSelectDay(cell.key)}>
                    <span className={styles.dayNumber}>{cell.ymd.day}</span>
                    <span className={styles.dayMarks} aria-hidden='true'>
                      {counts.total > 0 && (
                        <span className={styles.dayCount}>{counts.total}</span>
                      )}
                      {counts.pending > 0 && (
                        <span className={styles.dayPending} />
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
