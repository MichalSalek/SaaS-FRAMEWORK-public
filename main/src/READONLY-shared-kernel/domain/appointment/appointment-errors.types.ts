/**
 * Appointment domain errors.
 *
 * APPOINTMENT_NOT_FOUND covers a missing row AND one the caller is not a side of (anti-enumeration,
 * parity with MESSAGING_PAIR_NOT_FOUND): one 404, so ids cannot be probed.
 * APPOINTMENT_STALE = the caller acted on a revision or status that has moved on (409): reload.
 * APPOINTMENT_TRANSITION_NOT_ALLOWED = the policy refuses this action for this side and status (409).
 * A pair that is not ACTIVE reuses CLIENT_UNAUTHORIZED_ACCESS and a foreign `session_id` reuses
 * SESSION_CONTAINER_NOT_FOUND; both are owned by their own domain maps.
 */

export type AppointmentNotFoundError = {
  type: 'APPOINTMENT_NOT_FOUND';
  appointmentId: string;
};

export type AppointmentStaleError = {
  type: 'APPOINTMENT_STALE';
  appointmentId: string;
};

export type AppointmentTransitionNotAllowedError = {
  type: 'APPOINTMENT_TRANSITION_NOT_ALLOWED';
  appointmentId: string;
};

export type AppointmentInPastError = {
  type: 'APPOINTMENT_IN_PAST';
};

export type AppointmentTooFarError = {
  type: 'APPOINTMENT_TOO_FAR';
  horizonDays: number;
};

export type AppointmentOpenLimitError = {
  type: 'APPOINTMENT_OPEN_LIMIT';
  limit: number;
};

export type AppointmentError =
  | AppointmentNotFoundError
  | AppointmentStaleError
  | AppointmentTransitionNotAllowedError
  | AppointmentInPastError
  | AppointmentTooFarError
  | AppointmentOpenLimitError;
