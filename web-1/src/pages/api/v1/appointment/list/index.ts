import { requireBookingEnabled } from '@app/feature-flags/feature-flags.guard';
import { defineEndpoint } from '@app/http/define-endpoint';
import { mapErrorToResponse } from '@app/http/error-mapper';
import { listAppointments_IO } from '@domain/appointment/operations/appointment-list.operations';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APPOINTMENT_CONTRACTS } from '@kernel/domain/appointment/appointment.contracts';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';

export default defineEndpoint(APPOINTMENT_CONTRACTS.APPOINTMENT_LIST, {
  // BOOKING_ENABLED kill-switch: 404 before auth and body validation (flag OFF = route unreachable).
  preAuth: requireBookingEnabled,
  handle: async ({ input, ctx, res, ok }) => {
    const { currentUser } = requireAuthenticatedContext(ctx);

    const result = await listAppointments_IO({
      currentUser,
      ...(input.from !== undefined && { from: input.from }),
      ...(input.to !== undefined && { to: input.to }),
      ...(input.client_user_id !== undefined && {
        client_user_id: input.client_user_id,
      }),
    });
    if (!result.success) {
      return mapErrorToResponse(res, result.error);
    }

    ok(result.data, APP_EVENTS.INFO.APPOINTMENT.APPOINTMENTS_FETCHED);
  },
});
