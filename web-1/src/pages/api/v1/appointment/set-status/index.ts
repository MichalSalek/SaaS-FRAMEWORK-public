import { requireBookingEnabled } from '@app/feature-flags/feature-flags.guard';
import { defineEndpoint } from '@app/http/define-endpoint';
import { mapErrorToResponse } from '@app/http/error-mapper';
import { setAppointmentStatus_IO } from '@domain/appointment/operations/appointment-transition.operations';
import { scheduleAppointmentEffects } from '@domain/appointment/appointment-notify.helper';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APPOINTMENT_CONTRACTS } from '@kernel/domain/appointment/appointment.contracts';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';

export default defineEndpoint(APPOINTMENT_CONTRACTS.APPOINTMENT_SET_STATUS, {
  // BOOKING_ENABLED kill-switch: 404 before auth and body validation (flag OFF = route unreachable).
  preAuth: requireBookingEnabled,
  handle: async ({ input, ctx, res, ok, audit }) => {
    const { currentUser } = requireAuthenticatedContext(ctx);

    const result = await setAppointmentStatus_IO({
      currentUser,
      appointment_id: input.appointment_id,
      revision: input.revision,
      action: input.action,
    });
    if (!result.success) {
      return mapErrorToResponse(res, result.error);
    }

    audit(APP_EVENTS.INFO.APPOINTMENT.APPOINTMENT_STATUS_CHANGED, {
      user: { id: currentUser.id },
      requestBody: {
        appointment_id: input.appointment_id,
        action: input.action,
      },
      responseBody: { status: result.data.appointment.status },
    });
    scheduleAppointmentEffects(result.data.effects);

    ok(
      { appointment: result.data.appointment },
      APP_EVENTS.INFO.APPOINTMENT.APPOINTMENT_STATUS_CHANGED
    );
  },
});
