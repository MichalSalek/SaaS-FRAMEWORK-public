// Appointment errors (kernel `AppointmentError`).
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import type { AppointmentError } from '@kernel/domain/appointment/appointment-errors.types';
import {
  respondConflict,
  respondNotFound,
  respondUnprocessable,
} from '../http.responses.utils';
import type { ErrorResponderMap, OwnErrors } from './error-map.types';

const EVENTS = APP_EVENTS.INFO.APPOINTMENT;

export const appointmentErrorMap = {
  // Anti-enumeration: a missing appointment and one the caller is not a side of are the same 404.
  APPOINTMENT_NOT_FOUND: res =>
    respondNotFound(res, EVENTS.APPOINTMENT_NOT_FOUND, undefined),

  APPOINTMENT_STALE: res =>
    respondConflict(res, EVENTS.APPOINTMENT_STALE, undefined),

  APPOINTMENT_TRANSITION_NOT_ALLOWED: res =>
    respondConflict(res, EVENTS.APPOINTMENT_TRANSITION_NOT_ALLOWED, undefined),

  APPOINTMENT_OPEN_LIMIT: (res, error) =>
    respondConflict(res, EVENTS.APPOINTMENT_OPEN_LIMIT, {
      limit: error.limit,
    }),

  // 422: the body is valid, a business rule refuses the time.
  APPOINTMENT_IN_PAST: res =>
    respondUnprocessable(res, EVENTS.APPOINTMENT_IN_PAST, undefined),

  APPOINTMENT_TOO_FAR: (res, error) =>
    respondUnprocessable(res, EVENTS.APPOINTMENT_TOO_FAR, {
      horizonDays: error.horizonDays,
    }),
} satisfies ErrorResponderMap<OwnErrors<AppointmentError>>;
