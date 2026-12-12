// Which clients already have a visit ahead in the stylist's calendar. The client list uses it so
// "Dawno nie była" never sits beside a client who is booked for tomorrow: the recency data knows
// past visits only. One calendar window from today (the list endpoint allows 62 days), cached
// with the calendar's own reads.

import { useMemo } from 'react';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { usePublicFeatureFlag } from '../../../application/feature-flags/client-feature-flags';
import {
  addDays,
  dayKeyOfInstant,
  parseYmdKey,
} from './appointments.zone.helpers';
import { dayRange, isActiveStatus } from './appointments.calendar.helpers';
import { useAppointmentsRange } from './hooks/useAppointmentsList';
import { useNow } from './hooks/useNow';

const WINDOW_DAYS = 60;

export function useClientsWithUpcomingVisit(): ReadonlySet<string> {
  const bookingEnabled = usePublicFeatureFlag(
    FEATURE_FLAG_KEYS.BOOKING_ENABLED
  );
  const now = useNow();
  const dayKey = dayKeyOfInstant(now);
  const range = useMemo(() => {
    const ymd = parseYmdKey(dayKey);
    if (ymd === null) {
      return null;
    }
    return {
      from: dayRange(ymd).from,
      to: dayRange(addDays(ymd, WINDOW_DAYS)).from,
    };
  }, [dayKey]);
  const { appointments } = useAppointmentsRange(range, bookingEnabled);
  return useMemo(() => {
    const ids = new Set<string>();
    const nowMs = now.getTime();
    for (const visit of appointments) {
      if (
        visit.client_user_id !== null &&
        isActiveStatus(visit.status) &&
        new Date(visit.starts_at).getTime() >= nowMs
      ) {
        ids.add(visit.client_user_id);
      }
    }
    return ids;
  }, [appointments, now]);
}
