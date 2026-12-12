import { redactAuditPayload } from '@app/event-log/event-log-io.wrapper';
import { requireBookingEnabled } from '@app/feature-flags/feature-flags.guard';
import { defineEndpoint } from '@app/http/define-endpoint';
import { mapErrorToResponse } from '@app/http/error-mapper';
import { createAppointment_IO } from '@domain/appointment/operations/appointment-create.operation';
import { scheduleAppointmentEffects } from '@domain/appointment/appointment-notify.helper';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APPOINTMENT_CONTRACTS } from '@kernel/domain/appointment/appointment.contracts';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';

export default defineEndpoint(APPOINTMENT_CONTRACTS.APPOINTMENT_CREATE, {
  // BOOKING_ENABLED kill-switch: 404 before auth and body validation (flag OFF = route unreachable).
  preAuth: requireBookingEnabled,
  handle: async ({ input, ctx, res, created, audit }) => {
    const { currentUser } = requireAuthenticatedContext(ctx);

    const result = await createAppointment_IO({
      currentUser,
      starts_at: input.starts_at,
      ...(input.counterpart_id !== undefined && {
        counterpart_id: input.counterpart_id,
      }),
      ...(input.duration_minutes !== undefined && {
        duration_minutes: input.duration_minutes,
      }),
      ...(input.note !== undefined && { note: input.note }),
      ...(input.session_id !== undefined && { session_id: input.session_id }),
      ...(input.guest_name !== undefined && { guest_name: input.guest_name }),
    });
    if (!result.success) {
      return mapErrorToResponse(res, result.error);
    }

    // No note, guest name or counterpart id in the audit row: the allowlist keeps free text out.
    audit(APP_EVENTS.INFO.APPOINTMENT.APPOINTMENT_CREATED, {
      user: { id: currentUser.id },
      requestBody: redactAuditPayload(input, ['duration_minutes']),
      responseBody: {
        appointment_id: result.data.appointment.id,
        status: result.data.appointment.status,
        is_guest: result.data.appointment.is_guest,
      },
    });
    scheduleAppointmentEffects(result.data.effects);

    created(
      { appointment: result.data.appointment },
      APP_EVENTS.INFO.APPOINTMENT.APPOINTMENT_CREATED
    );
  },
});
