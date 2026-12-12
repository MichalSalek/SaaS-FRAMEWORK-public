// The three appointment commands. Each fires its booking flow step on success (appointment-flow-tracking).
// Every one refreshes the whole list prefix when it SETTLES, success or not: a 409 APPOINTMENT_STALE
// means the other side moved first, and the refetch is how the screen catches up. The interceptor shows
// the event's own message ("Wizyta zmieniła się w międzyczasie...").

import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import type { APPOINTMENT_DTO_API_V1 } from '@kernel/models/appointment/appointment.dto';
import {
  trackAppointmentCreated,
  trackAppointmentStatus,
  trackAppointmentTimeChanged,
} from '../appointment-flow-tracking';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import {
  createAppointment_IO,
  proposeAppointmentTime_IO,
  setAppointmentStatus_IO,
} from '../../../../domain/appointment/appointmentIO.possibilities.api';

type CreateRequest = APPOINTMENT_DTO_API_V1['APPOINTMENT_CREATE']['REQUEST'];
type StatusRequest =
  APPOINTMENT_DTO_API_V1['APPOINTMENT_SET_STATUS']['REQUEST'];
type ProposeRequest =
  APPOINTMENT_DTO_API_V1['APPOINTMENT_PROPOSE_TIME']['REQUEST'];

const SET_STATUS_MUTATION_KEY = ['appointment', 'set-status'] as const;

function useInvalidateAppointments() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.appointment.listAll });
}

export function useCreateAppointment() {
  const invalidate = useInvalidateAppointments();
  return useMutation({
    mutationFn: (payload: CreateRequest) => createAppointment_IO(payload),
    onSuccess: data => trackAppointmentCreated(data.appointment),
    onSettled: invalidate,
  });
}

export function useSetAppointmentStatus() {
  const invalidate = useInvalidateAppointments();
  return useMutation({
    mutationKey: SET_STATUS_MUTATION_KEY,
    mutationFn: (payload: StatusRequest) => setAppointmentStatus_IO(payload),
    onSuccess: (data, payload) =>
      trackAppointmentStatus(payload.action, data.appointment),
    onSettled: invalidate,
  });
}

/**
 * Ids of the visits whose status command is in flight right now. One `useMutation` observer only
 * knows its LAST call, so a list that answers several requests in a row reads the pending set from
 * the mutation cache instead.
 */
export function usePendingStatusAppointmentIds(): ReadonlySet<string> {
  const ids = useMutationState({
    filters: { mutationKey: SET_STATUS_MUTATION_KEY, status: 'pending' },
    select: mutation =>
      (mutation.state.variables as StatusRequest | undefined)?.appointment_id,
  });
  return new Set(ids.filter((id): id is string => id !== undefined));
}

export function useProposeAppointmentTime() {
  const invalidate = useInvalidateAppointments();
  return useMutation({
    mutationFn: (payload: ProposeRequest) => proposeAppointmentTime_IO(payload),
    onSuccess: data => trackAppointmentTimeChanged(data.appointment),
    onSettled: invalidate,
  });
}
