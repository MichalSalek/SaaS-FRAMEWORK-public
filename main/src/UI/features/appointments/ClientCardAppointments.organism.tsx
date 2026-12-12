// UI/features/appointments/ClientCardAppointments.organism.tsx
// "Wizyty w kalendarzu" on the stylist's client card: what is booked with this client and what was.
// It is separate from "Dodaj wizytę" (a record of a visit that happened); this one is the calendar.
//
// DECISION: the section hides itself while booking is off, and shows nothing but its title and the
// plan button while the read is loading or failed, so a failed read never claims "no visits". The
// list is the client-filtered read of the backend (newest first, at most 50), split here into the
// upcoming ones (soonest first) and the rest.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarPlusIcon } from '@phosphor-icons/react';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { usePublicFeatureFlag } from '../../../application/feature-flags/client-feature-flags';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { ErrorStateMolecule } from '../../components/ErrorState/ErrorState.molecule';
import { AppointmentDetailsSheetOrganism } from './AppointmentDetailsSheet.organism';
import { AppointmentPlanSheetOrganism } from './AppointmentPlanSheet.organism';
import { AppointmentRowMolecule } from './AppointmentRow.molecule';
import {
  defaultRequestStart,
  isActiveStatus,
} from './appointments.calendar.helpers';
import { useClientAppointments } from './hooks/useAppointmentsList';
import { useBookableCounterparts } from './hooks/useBookableCounterparts';
import { useNow } from './hooks/useNow';
import styles from './Appointments.module.css';

export function ClientCardAppointmentsOrganism({
  clientUserId,
}: {
  clientUserId: string;
}) {
  const t = useTranslations('appointments');
  const tButtons = useTranslations('buttons');
  const bookingEnabled = usePublicFeatureFlag(
    FEATURE_FLAG_KEYS.BOOKING_ENABLED
  );
  const now = useNow();
  const [planKey, setPlanKey] = useState(0);
  const [planOpen, setPlanOpen] = useState(false);
  const [details, setDetails] = useState<{
    key: number;
    open: boolean;
    snapshot: AppointmentDto;
  } | null>(null);

  const list = useClientAppointments(clientUserId, bookingEnabled);
  const { options } = useBookableCounterparts('STYLIST');
  const pair = options.find(option => option.counterpartId === clientUserId);

  if (!bookingEnabled) {
    return null;
  }

  const nowMs = now.getTime();
  const upcoming = list.appointments
    .filter(
      a => isActiveStatus(a.status) && new Date(a.starts_at).getTime() >= nowMs
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const earlier = list.appointments.filter(a => !upcoming.includes(a));
  const freshDetails =
    details === null
      ? null
      : (list.appointments.find(a => a.id === details.snapshot.id) ??
        details.snapshot);

  const renderList = (items: AppointmentDto[]) => (
    <ul className={styles.visitList}>
      {items.map(appointment => (
        <li key={appointment.id}>
          <AppointmentRowMolecule
            appointment={appointment}
            withDate
            onSelect={selected =>
              setDetails(previous => ({
                key: (previous?.key ?? 0) + 1,
                open: true,
                snapshot: selected,
              }))
            }
          />
        </li>
      ))}
    </ul>
  );

  return (
    <section
      className={styles.listCard}
      data-app-section='plain'
      aria-labelledby='client-card-appointments'>
      <h2
        id='client-card-appointments'
        className={styles.sectionTitle}
        data-app-section-title=''>
        {t('clientCardTitle')}
      </h2>
      {pair !== undefined && (
        <ButtonAtom
          variant='outlined'
          size='md'
          icon={<CalendarPlusIcon size={18} />}
          onClick={() => {
            setPlanKey(key => key + 1);
            setPlanOpen(true);
          }}>
          {t('planVisit')}
        </ButtonAtom>
      )}
      {list.isError && !list.hasData ? (
        <ErrorStateMolecule
          message={t('loadError')}
          retryLabel={tButtons('retry')}
          onRetry={() => void list.refetch()}
        />
      ) : list.hasData && list.appointments.length === 0 ? (
        <p className={styles.hint}>{t('clientCardEmpty')}</p>
      ) : (
        <>
          {upcoming.length > 0 && renderList(upcoming)}
          {earlier.length > 0 && (
            <>
              <h3 className={styles.panelTitle}>{t('earlier')}</h3>
              {renderList(earlier)}
            </>
          )}
        </>
      )}
      {pair !== undefined && (
        <AppointmentPlanSheetOrganism
          key={`plan-${String(planKey)}`}
          open={planOpen}
          onOpenChange={setPlanOpen}
          side='STYLIST'
          initial={defaultRequestStart(now)}
          appointments={list.appointments}
          presetPairId={pair.pairId}
          loadDayVisits
        />
      )}
      {details !== null && freshDetails !== null && (
        <AppointmentDetailsSheetOrganism
          key={`details-${String(details.key)}`}
          open={details.open}
          onOpenChange={open =>
            setDetails(previous =>
              previous === null ? null : { ...previous, open }
            )
          }
          appointment={freshDetails}
          appointments={list.appointments}
          initialPanel='view'
          loadDayVisits
        />
      )}
    </section>
  );
}
