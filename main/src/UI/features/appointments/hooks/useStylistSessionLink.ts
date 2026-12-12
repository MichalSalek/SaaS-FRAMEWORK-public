// Whether the stylist can open the inspiration session a request came with. A request carries its
// `session_id` from the day it is sent, but the stylist reads a session only while it is shared with
// her (not a draft, not one the client closed unshared or deleted since). The access rule lives in the
// backend, so the sheet asks it once when it opens and offers the link only on success: no dead link,
// no 404 behind a tap.

import { useQuery } from '@tanstack/react-query';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { buildRoute } from '../../../../application/routing/buildRoute';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import { getSessionContainerById_IO } from '../../../../domain/session-container/sessionContainerIO.possibilities.api';

/** The stylist-side session route of a request, or null when the request has no session or is not hers. */
function sessionLinkTarget(appointment: AppointmentDto): string | null {
  if (appointment.my_side !== 'STYLIST' || appointment.session_id === null) {
    return null;
  }
  return buildRoute(ROUTES_FRONT.SESSION_DETAIL, {
    sessionId: appointment.session_id,
  });
}

/** The href to the request's session when she can read it, else null (also while it is checked). */
export function useStylistSessionLink(
  appointment: AppointmentDto,
  enabled: boolean
): string | null {
  const href = sessionLinkTarget(appointment);
  const sessionId = appointment.session_id;
  const query = useQuery({
    // Under `byId`, so a session mutation that invalidates the detail refreshes this check too.
    queryKey: [
      ...queryKeys.sessionContainer.byId(sessionId ?? ''),
      'appointment-access',
    ],
    // DECISION: the signal is NOT handed to the IO call. A query-cache GET with a signal is a
    // 'background' read, which still toasts a 403 ("Brak dostępu do tej sesji") and that is exactly
    // the answer for a session she may no longer read. Without it the read is 'foreground' and
    // `silentBusinessError` keeps the refusal quiet. The signal still drops an answer that arrives
    // after the sheet is gone.
    queryFn: async ({ signal }) => {
      const response = await getSessionContainerById_IO(
        { session_id: sessionId ?? '' },
        { silentBusinessError: true }
      );
      signal.throwIfAborted();
      return response.session.id;
    },
    enabled: enabled && href !== null,
    staleTime: 60_000,
    // A refusal never recovers within the sheet; retrying only repeats it.
    retry: false,
  });
  return href !== null && query.isSuccess ? href : null;
}
