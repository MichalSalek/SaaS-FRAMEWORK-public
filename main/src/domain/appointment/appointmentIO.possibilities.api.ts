import { contractEndpoint } from '../../application/http/io';
import { APPOINTMENT_CONTRACTS } from '@kernel/domain/appointment/appointment.contracts';

// Visit appointments ("zapisy na wizytę"). Every call derives URL, verb and payload from its kernel
// contract; cache invalidation and feedback live in the hooks (UI/features/appointments/hooks).
const C = APPOINTMENT_CONTRACTS;

export const createAppointment_IO = contractEndpoint(C.APPOINTMENT_CREATE);

export const setAppointmentStatus_IO = contractEndpoint(
  C.APPOINTMENT_SET_STATUS
);

export const proposeAppointmentTime_IO = contractEndpoint(
  C.APPOINTMENT_PROPOSE_TIME
);

export const listAppointments_IO = contractEndpoint(C.APPOINTMENT_LIST);
