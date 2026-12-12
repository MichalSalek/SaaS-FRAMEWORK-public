// UI/features/notifications/hooks/useNotifications.ts
// TQ v5 hooks of the notification centre: the bell's unread count (polled), the
// list (on the screen only) and the read marker.
//
// DECISION:
// Away from the list, one light COUNT every 60 s replaces the three queries the
// v1 bell summed (dashboard feed, pending requests, salon invitations).
// The open list already includes the full unread count for the role. refetchOnWindowFocus
// is off globally (Capacitor fires focus on every resume and keyboard), so the
// notifications refresh on the native resume signal explicitly, plus whenever a
// mutation that creates or closes a notification invalidates it.
//
// The appointment lists follow the same signals (resume, and a rise of the unread count: a request,
// an answer or a new time arrives as a notification): they refetch only when a screen has them open.

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/router';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { NOTIFICATIONS_DTO_API_V1 } from '@kernel/models/notifications/notifications.dto';
import {
  getRecentNotifications_IO,
  getUnreadNotificationsCount_IO,
  markNotificationsRead_IO,
} from '../../../../domain/notifications/notificationsIO.possibilities.api';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import { onAppStateChange } from '../../../../application/platform/app-state';

const UNREAD_POLL_MS = 60_000;

export const unreadNotificationsQueryOptions = (enabled: boolean) =>
  queryOptions({
    queryKey: queryKeys.notifications.unreadCount,
    queryFn: ({ signal }) =>
      getUnreadNotificationsCount_IO(undefined, { signal }),
    enabled,
    staleTime: 30_000,
    refetchInterval: UNREAD_POLL_MS,
  });

export function useUnreadNotificationsCount(enabled = true) {
  const queryClient = useQueryClient();
  const onList =
    useRouter().pathname.replace(/\/$/, '') === ROUTES_FRONT.NOTIFICATIONS;
  const lightEnabled = enabled && !onList;
  const unread = useQuery({
    ...unreadNotificationsQueryOptions(lightEnabled),
    subscribed: lightEnabled,
  });
  // The page owns the only timer for the list. The bell observes its server total,
  // including unread rows outside the visible page.
  const recent = useQuery({
    ...recentNotificationsQueryOptions(false),
    subscribed: enabled && onList,
    select: data => data.unread_count,
  });

  // Native resume: the app may have been in the background for hours.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void onAppStateChange(({ isActive }) => {
      if (isActive) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.notifications.all,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.appointment.listAll,
        });
      }
    }).then(remove => {
      if (cancelled) {
        remove();
      } else {
        dispose = remove;
      }
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [enabled, queryClient]);

  const lightCount = unread.data?.unread_count;
  // A rise of the polled count is a new notification; an appointment one changes the open list.
  const previousLight = useRef<number | undefined>(undefined);
  useEffect(() => {
    const before = previousLight.current;
    previousLight.current = lightCount;
    if (
      before !== undefined &&
      lightCount !== undefined &&
      lightCount > before
    ) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.appointment.listAll,
      });
    }
  }, [lightCount, queryClient]);
  // Keep the latest confirmed total while the newly opened screen refreshes.
  const listIsLatest =
    recent.dataUpdatedAt === unread.dataUpdatedAt
      ? onList
      : recent.dataUpdatedAt > unread.dataUpdatedAt;
  const count = listIsLatest
    ? (recent.data ?? lightCount)
    : (lightCount ?? recent.data);
  const source = onList ? recent : unread;
  return {
    count: enabled ? count : undefined,
    isError: source.isError,
    refetch: source.refetch,
  };
}

export const recentNotificationsQueryOptions = (enabled: boolean) =>
  queryOptions({
    queryKey: queryKeys.notifications.recent,
    queryFn: ({ signal }) => getRecentNotifications_IO(undefined, { signal }),
    enabled,
    staleTime: 15_000,
    refetchInterval: UNREAD_POLL_MS,
    refetchOnWindowFocus: true,
  });

export function useRecentNotifications(enabled = true) {
  return useQuery(recentNotificationsQueryOptions(enabled));
}

/**
 * Opening the list marks what it showed as read. Silent on purpose (Style
 * Policy 46: a read marker celebrates nothing). A fresh server response accounts
 * for notifications that arrived after the acknowledged watermark.
 */
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input: NOTIFICATIONS_DTO_API_V1['NOTIFICATIONS_MARK_READ']['REQUEST']
    ) => markNotificationsRead_IO(input, { silentBusinessError: true }),
    retry: 2,
    meta: { suppressGlobalError: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.notifications.all,
      });
    },
  });
}
