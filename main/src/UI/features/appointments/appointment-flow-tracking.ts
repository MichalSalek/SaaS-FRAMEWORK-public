// UI/features/appointments/appointment-flow-tracking.ts
// The booking flow steps (`appointment_*`), fired on the OUTCOME of a command from the response the
// API returned, so the side and the guest flag are the server's, not the screen's. Properties are
// facts only: no names, ids, notes or times of the visit.

import type {
  AppointmentDto,
  APPOINTMENT_DTO_API_V1,
} from '@kernel/models/appointment/appointment.dto';
import { trackFlowStep } from '../../../application/analytics/flow-events';

type StatusAction =
  APPOINTMENT_DTO_API_V1['APPOINTMENT_SET_STATUS']['REQUEST']['action'];

const roleOf = (appointment: AppointmentDto): 'stylist' | 'client' =>
  appointment.my_side === 'STYLIST' ? 'stylist' : 'client';

/** A visit was stored: the stylist plans one (guest or paired) or the client sends a request. */
export function trackAppointmentCreated(appointment: AppointmentDto): void {
  const linkedSession = appointment.session_id !== null;
  if (appointment.my_side === 'CLIENT') {
    trackFlowStep('appointment', 'request_sent', {
      linked_session: linkedSession,
      measurement_version: 1,
    });
    return;
  }
  trackFlowStep('appointment', 'planned', {
    kind: appointment.is_guest ? 'guest' : 'paired',
    linked_session: linkedSession,
    measurement_version: 1,
  });
}

/** CONFIRM, DECLINE or CANCEL succeeded. A client's CANCEL is the withdrawal of her own request. */
export function trackAppointmentStatus(
  action: StatusAction,
  appointment: AppointmentDto
): void {
  const props = { role: roleOf(appointment), measurement_version: 1 };
  switch (action) {
    case 'CONFIRM':
      trackFlowStep('appointment', 'request_confirmed', props);
      return;
    case 'DECLINE':
      trackFlowStep('appointment', 'request_declined', props);
      return;
    case 'CANCEL':
      trackFlowStep(
        'appointment',
        appointment.my_side === 'CLIENT' ? 'request_withdrawn' : 'cancelled',
        props
      );
      return;
  }
}

/** The stylist moved a visit to another time. */
export function trackAppointmentTimeChanged(appointment: AppointmentDto): void {
  trackFlowStep('appointment', 'time_changed', {
    role: roleOf(appointment),
    measurement_version: 1,
  });
}
