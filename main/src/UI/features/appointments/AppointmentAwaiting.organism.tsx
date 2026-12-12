// UI/features/appointments/AppointmentAwaiting.organism.tsx
// "Czekają na Ciebie": requests the other side proposed and the caller has to answer. Confirm, book
// another time (opens the visit; saved at once) or decline, without leaving the list. In practice the
// stylist answers a client's request; a client only sees a row here for an old stylist proposal. Which
// of the three buttons exist comes from the kernel rules (`getAppointmentActions`): a request whose
// pair is gone can only be declined.

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { appointmentDisplayName } from './AppointmentRow.molecule';
import { formatVisitWhen } from './appointments.format.helpers';
import { getAppointmentActions } from './appointments.rules.helpers';
import {
  usePendingStatusAppointmentIds,
  useSetAppointmentStatus,
} from './hooks/useAppointmentMutations';
import type { DetailsPanel } from './AppointmentDetailsSheet.organism';
import styles from './Appointments.module.css';

export function AppointmentAwaitingOrganism({
  items,
  onOpen,
}: {
  items: readonly AppointmentDto[];
  onOpen: (appointment: AppointmentDto, panel: DetailsPanel) => void;
}) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  const setStatus = useSetAppointmentStatus();
  // Answers can overlap (two requests in a row): every visit with a command in flight is busy.
  const pendingIds = usePendingStatusAppointmentIds();
  const [declining, setDeclining] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  const answer = (appointment: AppointmentDto, action: 'CONFIRM' | 'DECLINE') =>
    setStatus.mutate(
      {
        appointment_id: appointment.id,
        revision: appointment.revision,
        action,
      },
      {
        onSettled: () =>
          setDeclining(current =>
            current === appointment.id ? null : current
          ),
      }
    );

  return (
    <section
      className={styles.awaiting}
      data-app-section='plain'
      aria-labelledby='appointments-awaiting'>
      <h2
        id='appointments-awaiting'
        className={styles.sectionTitle}
        data-app-section-title=''>
        {t('awaitingTitle')}
      </h2>
      <ul className={styles.awaitingList}>
        {items.map(appointment => {
          const asking = declining === appointment.id;
          const busy = pendingIds.has(appointment.id);
          const actions = getAppointmentActions(appointment, new Date());
          return (
            <li key={appointment.id} className={styles.awaitingItem}>
              <div className={styles.awaitingText}>
                <span className={styles.visitName}>
                  {appointmentDisplayName(appointment, t)}
                </span>
                <span className={styles.visitWhen}>
                  {formatVisitWhen(appointment.starts_at, locale)}
                </span>
                {appointment.note !== null && appointment.note.length > 0 && (
                  <span className={styles.visitNote} data-truncate='content'>
                    {appointment.note}
                  </span>
                )}
                {/* A text marker, not a link: whether the stylist can still open the session is
                    known only to the backend, and the list does not ask per row. The sheet links. */}
                {appointment.my_side === 'STYLIST' &&
                  appointment.session_id !== null && (
                    <span className={styles.visitNote}>{t('fromSession')}</span>
                  )}
              </div>
              {asking ? (
                <div
                  className={styles.awaitingActions}
                  role='group'
                  aria-label={t('declineConfirmTitle')}>
                  <span className={styles.awaitingQuestion}>
                    {t('declineConfirmTitle')}
                  </span>
                  <ButtonAtom
                    variant='danger'
                    size='md'
                    loading={busy}
                    onClick={() => answer(appointment, 'DECLINE')}>
                    {t('decline')}
                  </ButtonAtom>
                  <ButtonAtom
                    variant='outlined'
                    size='md'
                    disabled={busy}
                    onClick={() => setDeclining(null)}>
                    {t('keep')}
                  </ButtonAtom>
                </div>
              ) : (
                <div className={styles.awaitingActions}>
                  {actions.confirm && (
                    <ButtonAtom
                      variant='primary'
                      size='md'
                      className={styles.awaitingMain}
                      loading={busy}
                      onClick={() => answer(appointment, 'CONFIRM')}>
                      {t('confirm')}
                    </ButtonAtom>
                  )}
                  {actions.propose && (
                    <ButtonAtom
                      variant='outlined'
                      size='md'
                      disabled={busy}
                      onClick={() => onOpen(appointment, 'propose')}>
                      {t('proposeShort')}
                    </ButtonAtom>
                  )}
                  {actions.decline && (
                    <ButtonAtom
                      variant='outlined'
                      size='md'
                      disabled={busy}
                      onClick={() => setDeclining(appointment.id)}>
                      {t('decline')}
                    </ButtonAtom>
                  )}
                  {!actions.confirm && !actions.propose && !actions.decline && (
                    <span className={styles.hint}>{t('noActions')}</span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
