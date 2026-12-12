// Reads of the appointment list. Every key shares the `appointment/list` prefix, so one
// invalidation after a mutation refreshes the month grid, the awaiting list, the dashboard line and a
// client card at once.

import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { TIME } from '@kernel/application/constants.config';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import { listAppointments_IO } from '../../../../domain/appointment/appointmentIO.possibilities.api';

const STALE_MS = 30_000;

// The global `refetchOnWindowFocus` is off (a native resume fires focus on every keyboard), so an
// open list asks for it: coming back to the tab or window shows the current calendar. The native
// resume and a new notification invalidate the same prefix (useNotifications).
const listQueryOptions = {
  staleTime: STALE_MS,
  refetchOnWindowFocus: true,
} as const;

const EMPTY: readonly AppointmentDto[] = Object.freeze([]);

interface AppointmentRange {
  from: string;
  to: string;
}

/** One window of the caller's calendar (at most 62 days) plus the requests waiting for her answer. */
export function useAppointmentsRange(
  range: AppointmentRange | null,
  enabled: boolean
) {
  const query = useQuery({
    queryKey: queryKeys.appointment.list(range ?? {}),
    queryFn: ({ signal }) => listAppointments_IO(range ?? {}, { signal }),
    enabled: enabled && range !== null,
    ...listQueryOptions,
    // The month the stylist leaves stays on screen while the next one loads; `isPlaceholderData`
    // tells the screen it is looking at the previous window (busy, and no "empty month" claim).
    placeholderData: previous => previous,
  });
  return {
    appointments: query.data?.appointments ?? EMPTY,
    awaitingMe: query.data?.awaiting_me ?? EMPTY,
    isLoading: query.isLoading,
    isError: query.isError,
    isFetching: query.isFetching,
    isPlaceholderData: query.isPlaceholderData,
    hasData: query.data !== undefined,
    refetch: query.refetch,
  };
}

/** The history of one client on the stylist's client card: newest first, past and upcoming. */
export function useClientAppointments(clientUserId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.appointment.list({ client_user_id: clientUserId }),
    queryFn: ({ signal }) =>
      listAppointments_IO({ client_user_id: clientUserId }, { signal }),
    enabled: enabled && clientUserId.length > 0,
    ...listQueryOptions,
  });
  return {
    appointments: query.data?.appointments ?? EMPTY,
    isLoading: query.isLoading,
    isError: query.isError,
    hasData: query.data !== undefined,
    refetch: query.refetch,
  };
}

const WINDOW_MS = APPOINTMENT_CONFIG.LIST_RANGE_MAX_DAYS * TIME.MS_PER_DAY;

/** The most windows either direction may reach: the booking horizon, rounded up to whole windows. */
const MAX_CLIENT_WINDOWS = Math.ceil(
  (APPOINTMENT_CONFIG.HORIZON_DAYS * TIME.MS_PER_DAY) / WINDOW_MS
);

/**
 * A client has no month grid: her list is read in 62-day windows going forward from `anchor` (the
 * start of today) or backward from it. `count` windows are loaded; "show more" raises it. The
 * contract caps one answer at 62 days, so a longer history is several reads, not one.
 */
export function useClientAppointmentWindows({
  anchor,
  direction,
  count,
  enabled,
}: {
  anchor: Date | null;
  direction: 'future' | 'past';
  count: number;
  enabled: boolean;
}) {
  const windows = useMemo(() => {
    if (anchor === null) {
      return [];
    }
    return Array.from({ length: count }, (_, index) => {
      const edge =
        anchor.getTime() +
        (direction === 'future' ? 1 : -1) * index * WINDOW_MS;
      const other = edge + (direction === 'future' ? 1 : -1) * WINDOW_MS;
      return {
        from: new Date(Math.min(edge, other)).toISOString(),
        to: new Date(Math.max(edge, other)).toISOString(),
      };
    });
  }, [anchor, direction, count]);

  const results = useQueries({
    queries: windows.map(range => ({
      queryKey: queryKeys.appointment.list(range),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listAppointments_IO(range, { signal }),
      enabled,
      ...listQueryOptions,
    })),
  });

  // Windows overlap at their edges only when the contract is inclusive on both ends; it is not, but
  // a visit read twice (a refetch racing a page) must still show once, so merge by id.
  const seen = new Map<string, AppointmentDto>();
  for (const result of results) {
    for (const item of result.data?.appointments ?? []) {
      seen.set(item.id, item);
    }
  }
  const appointments = [...seen.values()];

  const first = results[0]?.data;
  return {
    appointments,
    awaitingMe: first?.awaiting_me ?? EMPTY,
    // Only the first window is "the screen is loading": "show more" adds a window, and its read must
    // not replace the lists already on screen. It is signalled by `isLoadingMore` at the button.
    isLoading: results.length === 0 ? enabled : results[0]?.isLoading === true,
    isLoadingMore: results.slice(1).some(r => r.isLoading),
    // A failed "show more" read: the lists stay as they are and the button shows an error with a retry.
    isErrorMore: results.slice(1).some(r => r.isError),
    retryMore: () =>
      Promise.all(
        results
          .slice(1)
          .filter(r => r.isError)
          .map(r => r.refetch())
      ),
    isError: results.some(r => r.isError),
    hasData: results.some(r => r.data !== undefined),
    canLoadMore: count < MAX_CLIENT_WINDOWS,
    refetch: () => Promise.all(results.map(r => r.refetch())),
  };
}
