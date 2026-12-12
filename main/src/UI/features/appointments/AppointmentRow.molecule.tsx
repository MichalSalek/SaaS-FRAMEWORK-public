// UI/features/appointments/AppointmentRow.molecule.tsx
// One visit as a tappable row: who, when, how long, and its status in a pill. Used by the day view,
// the awaiting list, the client's list and the client card, so the same visit reads the same everywhere.

import { useLocale, useTranslations } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { StatusPillAtom } from '../../components/StatusPill/StatusPill.atom';
import { formatTime, formatVisitWhen } from './appointments.format.helpers';
import styles from './Appointments.module.css';

type TAppointments = ReturnType<typeof useTranslations<'appointments'>>;

/** The name a visit carries for the caller: the person, the guest label, or a role word. */
export function appointmentDisplayName(
  appointment: AppointmentDto,
  t: TAppointments
): string {
  if (appointment.is_guest) {
    return appointment.guest_name?.trim() || t('guestName');
  }
  const name = appointment.counterpart?.display_name.trim() ?? '';
  if (name.length > 0) {
    return name;
  }
  return appointment.my_side === 'STYLIST'
    ? t('clientFallback')
    : t('stylistFallback');
}

export function appointmentStatusPill(
  appointment: AppointmentDto,
  t: TAppointments
): { color: string; label: string } {
  switch (appointment.status) {
    case 'CONFIRMED':
      return { color: 'var(--color-success)', label: t('status.confirmed') };
    case 'PENDING':
      return {
        color: 'var(--color-warning)',
        label: appointment.awaiting_me
          ? t('status.pendingMine')
          : t('status.pending'),
      };
    case 'DECLINED':
      return { color: 'var(--color-error)', label: t('status.declined') };
    case 'CANCELLED':
    default:
      return {
        color: 'var(--color-text-secondary)',
        label: t('status.cancelled'),
      };
  }
}

export function AppointmentRowMolecule({
  appointment,
  onSelect,
  withDate = false,
  showTime = true,
}: {
  appointment: AppointmentDto;
  onSelect: (appointment: AppointmentDto) => void;
  /** Lists that span days show the date with the time; a day's slot shows the time only. */
  withDate?: boolean;
  /** A day's slot already carries the time in its own column, so the row leaves it out. */
  showTime?: boolean;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const name = appointmentDisplayName(appointment, t);
  const pill = appointmentStatusPill(appointment, t);
  const when = withDate
    ? formatVisitWhen(appointment.starts_at, locale)
    : formatTime(appointment.starts_at, locale);
  const hasMeta = showTime || appointment.duration_minutes !== null;
  return (
    <button
      type='button'
      className={styles.visitRow}
      onClick={() => onSelect(appointment)}>
      <span className={styles.visitHead}>
        <span className={styles.visitName}>{name}</span>
        <StatusPillAtom
          color={pill.color}
          label={pill.label}
          showDot={false}
          className={styles.visitPill}
        />
      </span>
      {hasMeta && (
        <span className={styles.visitMeta}>
          {showTime && <span className={styles.visitWhen}>{when}</span>}
          {appointment.duration_minutes !== null && (
            <span>
              {t('durationMinutes', { minutes: appointment.duration_minutes })}
            </span>
          )}
        </span>
      )}
      {appointment.note !== null && appointment.note.length > 0 && (
        <span className={styles.visitNote} data-truncate='content'>
          {appointment.note}
        </span>
      )}
      {appointment.my_side === 'STYLIST' && appointment.session_id !== null && (
        <span className={styles.visitNote}>{t('fromSession')}</span>
      )}
    </button>
  );
}
