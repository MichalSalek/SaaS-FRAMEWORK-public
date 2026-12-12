// The URL of the booking screen with the planning sheet open. Entry points elsewhere in the app
// (conversation header, session screens) link here; the screen reads the same parameters back
// (hooks/useAppointmentEntryIntent.ts).

import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';

export function buildAppointmentEntryHref({
  pairId,
  sessionId,
}: {
  /** The pair (conversation) the visit is with; omitted lets her choose. */
  pairId?: string | null;
  /** A session the request is linked to (client side). */
  sessionId?: string | null;
}): string {
  const params = new URLSearchParams({ new: '1' });
  if (pairId) {
    params.set('pair', pairId);
  }
  if (sessionId) {
    params.set('session', sessionId);
  }
  return `${ROUTES_FRONT.APPOINTMENTS}?${params.toString()}`;
}
