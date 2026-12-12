// "Today" for the dashboard line: how many visits the stylist has today and how many requests wait
// for her answer. It is the same list read the calendar makes (one day), so both share a cache
// prefix and a mutation refreshes the line too.

import { dayKeyOfInstant, parseYmdKey } from '../appointments.zone.helpers';
import { countDay, dayRange } from '../appointments.calendar.helpers';
import { useAppointmentsRange } from './useAppointmentsList';
import { useNow } from './useNow';

export function useTodayAppointments(enabled: boolean) {
  // The clock ticks, so a dashboard left open past midnight moves to the new day by itself.
  const dayKey = dayKeyOfInstant(useNow());
  const ymd = parseYmdKey(dayKey);
  const range = useAppointmentsRange(
    ymd === null ? null : dayRange(ymd),
    enabled
  );
  const counts = countDay(range.appointments);
  return {
    visits: counts.total,
    requests: range.awaitingMe.length,
    isReady: range.hasData && !range.isPlaceholderData,
  };
}
