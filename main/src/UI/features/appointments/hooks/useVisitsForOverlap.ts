// The visits an overlap warning looks at: the range the screen already loaded plus, for a screen that
// has no calendar range (the client card), the visits of the day she chose, read on demand. Merged by
// id so a visit present in both shows once.

import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { dayRange } from '../appointments.calendar.helpers';
import { parseYmdKey } from '../appointments.zone.helpers';
import { useAppointmentsRange } from './useAppointmentsList';

export function useVisitsForOverlap({
  appointments,
  dayKey,
  enabled,
}: {
  /** The loaded range of the stylist's calendar. */
  appointments: readonly AppointmentDto[];
  dayKey: string;
  /** Read the chosen day too (the caller has no calendar range loaded). */
  enabled: boolean;
}): readonly AppointmentDto[] {
  const dayYmd = parseYmdKey(dayKey);
  const dayVisits = useAppointmentsRange(
    dayYmd === null ? null : dayRange(dayYmd),
    enabled
  );
  return enabled
    ? [
        ...appointments,
        ...dayVisits.appointments.filter(
          day => !appointments.some(known => known.id === day.id)
        ),
      ]
    : appointments;
}
