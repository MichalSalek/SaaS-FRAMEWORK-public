import { defineContracts } from '../../application/contracts/contract.types';
import { QUERY_FIELD } from '../../application/contracts/query-fields';
import {
  appointmentListSchema,
  appointmentResultSchema,
  createAppointmentSchema,
  proposeAppointmentTimeSchema,
  setAppointmentStatusSchema,
} from './appointment.contract-schemas';

/**
 * Appointments between a stylist and a connected client (plus the stylist's guest entries). Both
 * roles call these; the operation resolves the caller's side from the appointment itself. Every
 * handler first checks the BOOKING_ENABLED flag (404 while it is off).
 */
export const APPOINTMENT_CONTRACTS = defineContracts({
  APPOINTMENT_CREATE: {
    summary:
      'Klientka prosi o termin u swojej stylistki, a stylistka wpisuje wizytę (od razu potwierdzoną, także dla gościa bez konta).',
    group: 'APPOINTMENT',
    kind: 'COMMAND',
    path: 'appointment/create',
    method: 'POST',
    body: createAppointmentSchema,
    query: null,
    response: appointmentResultSchema,
    successEvents: ['APPOINTMENT_CREATED'],
    auditEvents: ['APPOINTMENT_CREATED'],
    access: 'STYLIST_AND_CLIENT',
    authCheck: true,
    limiterTier: 'strict',
  },
  APPOINTMENT_SET_STATUS: {
    summary:
      'Potwierdza lub odrzuca prośbę (stylistka), wycofuje własną prośbę (klientka) albo odwołuje potwierdzoną wizytę (tylko stylistka), zwraca ją. Wymaga numeru wersji, który widział wołający.',
    group: 'APPOINTMENT',
    kind: 'COMMAND',
    path: 'appointment/set-status',
    method: 'POST',
    body: setAppointmentStatusSchema,
    query: null,
    response: appointmentResultSchema,
    successEvents: ['APPOINTMENT_STATUS_CHANGED'],
    auditEvents: ['APPOINTMENT_STATUS_CHANGED'],
    access: 'STYLIST_AND_CLIENT',
    authCheck: true,
    limiterTier: 'default',
  },
  APPOINTMENT_PROPOSE_TIME: {
    summary:
      'Stylistka ustawia inny termin wizyty albo prośby klientki: wizyta jest od razu potwierdzona, klientka dostaje powiadomienie. Klientka nie zmienia terminu. Zwraca wizytę.',
    group: 'APPOINTMENT',
    kind: 'COMMAND',
    path: 'appointment/propose-time',
    method: 'POST',
    body: proposeAppointmentTimeSchema,
    query: null,
    response: appointmentResultSchema,
    successEvents: ['APPOINTMENT_TIME_PROPOSED'],
    auditEvents: ['APPOINTMENT_TIME_PROPOSED'],
    access: 'STYLIST_AND_CLIENT',
    authCheck: true,
    limiterTier: 'strict',
  },
  APPOINTMENT_LIST: {
    summary:
      'Zwraca wizyty z zakresu dat (do 62 dni) oraz prośby czekające na odpowiedź wołającego. Stylistka może zawęzić listę do jednej klientki.',
    group: 'APPOINTMENT',
    kind: 'QUERY',
    path: 'appointment/list',
    method: 'GET',
    body: null,
    query: {
      from: QUERY_FIELD.string(),
      to: QUERY_FIELD.string(),
      client_user_id: QUERY_FIELD.string(),
    },
    response: appointmentListSchema,
    successEvents: ['APPOINTMENTS_FETCHED'],
    auditEvents: [],
    access: 'STYLIST_AND_CLIENT',
    authCheck: true,
    limiterTier: 'default',
  },
});

export type AppointmentContracts = typeof APPOINTMENT_CONTRACTS;
