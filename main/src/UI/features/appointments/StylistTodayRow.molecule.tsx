// UI/features/appointments/StylistTodayRow.molecule.tsx
// The top line of the stylist's dashboard while booking is on: "Dziś 3 wizyty, 1 prośba czeka",
// one tap to the calendar. A plain row in the waiting list's frame, not a card with its own button:
// the one filled control of the dashboard stays the stage action.
//
// DECISION: the row shows only after the first read has answered. While it loads, or when the read
// fails, there is nothing to say, and a "Dziś bez wizyt" printed from a failed read would be a false
// statement; the calendar itself is one tap away in the tab bar and the drawer.

import { useTranslations } from 'next-intl';
import { CalendarDotsIcon } from '@phosphor-icons/react';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { usePublicFeatureFlag } from '../../../application/feature-flags/client-feature-flags';
import {
  NavRowListMolecule,
  NavRowMolecule,
} from '../../components/NavRow/NavRow.molecule';
import { useTodayAppointments } from './hooks/useTodayAppointments';

export function StylistTodayRowMolecule() {
  const t = useTranslations('components.appointmentEntry');
  const bookingEnabled = usePublicFeatureFlag(
    FEATURE_FLAG_KEYS.BOOKING_ENABLED
  );
  const { visits, requests, isReady } = useTodayAppointments(bookingEnabled);

  if (!bookingEnabled || !isReady) {
    return null;
  }

  const label =
    visits > 0 && requests > 0
      ? t('todayVisitsAndRequests', { visits, requests })
      : visits > 0
        ? t('todayVisits', { count: visits })
        : requests > 0
          ? t('todayNoneRequests', { requests })
          : t('todayNone');

  return (
    <NavRowListMolecule ariaLabel={t('todayLabel')}>
      <NavRowMolecule
        href={ROUTES_FRONT.APPOINTMENTS}
        icon={<CalendarDotsIcon />}
        label={label}
        description={t('todayHint')}
        trailing='disc'
      />
    </NavRowListMolecule>
  );
}
