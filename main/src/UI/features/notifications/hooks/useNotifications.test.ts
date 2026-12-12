import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusManager } from '@tanstack/react-query';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import {
  onAppStateChange,
  type AppStateListener,
} from '../../../../application/platform/app-state';
import {
  getRecentNotifications_IO,
  getUnreadNotificationsCount_IO,
  markNotificationsRead_IO,
} from '../../../../domain/notifications/notificationsIO.possibilities.api';
import {
  createQueryWrapper,
  makeTestQueryClient,
} from '../../../../test-utils/renderWithProviders';
import {
  useMarkNotificationsRead,
  useRecentNotifications,
  useUnreadNotificationsCount,
} from './useNotifications';

vi.mock(
  '../../../../domain/notifications/notificationsIO.possibilities.api',
  () => ({
    getRecentNotifications_IO: vi.fn(),
    getUnreadNotificationsCount_IO: vi.fn(),
    markNotificationsRead_IO: vi.fn(),
  })
);
vi.mock('../../../../application/platform/app-state', () => ({
  onAppStateChange: vi.fn(),
}));
const route = vi.hoisted(() => ({ pathname: '/app' }));
vi.mock('next/router', () => ({ useRouter: () => route }));

beforeEach(() => {
  vi.resetAllMocks();
  route.pathname = '/app';
  vi.mocked(onAppStateChange).mockResolvedValue(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

describe('notification refresh and read mutation', () => {
  it('ignores a slow standalone count that finishes after entering the list', async () => {
    let late: ((data: { unread_count: number }) => void) | undefined;
    vi.mocked(getUnreadNotificationsCount_IO)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            late = resolve;
          })
      )
      .mockResolvedValue({ unread_count: 2 });
    vi.mocked(getRecentNotifications_IO).mockResolvedValue({
      notifications: [],
      unread_count: 0,
    });
    const { result, rerender } = renderHook(
      () => ({
        list: useRecentNotifications(route.pathname === '/app/notifications'),
        bell: useUnreadNotificationsCount(),
      }),
      { wrapper: createQueryWrapper(makeTestQueryClient()) }
    );
    await waitFor(() => expect(late).toBeDefined());
    route.pathname = '/app/notifications';
    rerender();
    await waitFor(() => expect(result.current.bell.count).toBe(0));
    await act(async () => late?.({ unread_count: 9 }));
    route.pathname = '/app';
    rerender();
    await waitFor(() => expect(result.current.bell.count).toBe(2));
    expect(getUnreadNotificationsCount_IO).toHaveBeenCalledTimes(2);
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(1);
  });

  it('shares the server total on the list and keeps a newer arrival after marking older rows', async () => {
    route.pathname = '/app/notifications/';
    vi.mocked(getRecentNotifications_IO)
      .mockResolvedValueOnce({ notifications: [], unread_count: 31 })
      .mockResolvedValue({ notifications: [], unread_count: 1 });
    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 2,
    });
    let complete: ((result: { marked: number }) => void) | undefined;
    vi.mocked(markNotificationsRead_IO).mockImplementation(
      () =>
        new Promise(resolve => {
          complete = resolve;
        })
    );
    const { result, rerender } = renderHook(
      () => ({
        list: useRecentNotifications(route.pathname === '/app/notifications/'),
        bell: useUnreadNotificationsCount(),
        mark: useMarkNotificationsRead(),
      }),
      { wrapper: createQueryWrapper(makeTestQueryClient()) }
    );
    await waitFor(() => expect(result.current.bell.count).toBe(31));
    act(() => {
      result.current.mark.mutate({ newest_seen_at: '2026-10-24T10:00:00Z' });
    });
    await waitFor(() => expect(complete).toBeDefined());
    expect(result.current.bell.count).toBe(31);
    await act(async () => complete?.({ marked: 31 }));
    await waitFor(() => expect(result.current.bell.count).toBe(1));
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(2);
    expect(getUnreadNotificationsCount_IO).not.toHaveBeenCalled();

    route.pathname = '/app/account';
    rerender();
    await waitFor(() => expect(result.current.bell.count).toBe(2));
    expect(getUnreadNotificationsCount_IO).toHaveBeenCalledTimes(1);
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(2);
  });

  it('shows the last confirmed count during a failed list refresh and honours the account gate', async () => {
    route.pathname = '/app/notifications';
    const client = makeTestQueryClient();
    client.setQueryData(
      queryKeys.notifications.recent,
      { notifications: [], unread_count: 1 },
      { updatedAt: Date.now() - 60_000 }
    );
    client.setQueryData(queryKeys.notifications.unreadCount, {
      unread_count: 4,
    });
    vi.mocked(getRecentNotifications_IO).mockRejectedValue(
      new Error('offline')
    );
    const { result, rerender } = renderHook(
      ({ enabled }) => ({
        list: useRecentNotifications(enabled),
        bell: useUnreadNotificationsCount(enabled),
      }),
      { initialProps: { enabled: true }, wrapper: createQueryWrapper(client) }
    );
    await waitFor(() => expect(result.current.list.isError).toBe(true));
    expect(result.current.bell.count).toBe(4);
    vi.mocked(getRecentNotifications_IO).mockResolvedValue({
      notifications: [],
      unread_count: 3,
    });
    await act(async () => {
      await result.current.list.refetch();
    });
    await waitFor(() => expect(result.current.bell.count).toBe(3));
    rerender({ enabled: false });
    expect(result.current.bell.count).toBeUndefined();
    expect(getUnreadNotificationsCount_IO).not.toHaveBeenCalled();
  });

  it('retries an idempotent marker after one failed POST', async () => {
    vi.mocked(markNotificationsRead_IO)
      .mockRejectedValueOnce(new Error('temporary connection failure'))
      .mockResolvedValue({ marked: 2 });
    const { result } = renderHook(() => useMarkNotificationsRead(), {
      wrapper: createQueryWrapper(makeTestQueryClient()),
    });

    await act(async () => {
      await result.current.mutateAsync({
        newest_seen_at: '2026-10-24T10:00:00.000Z',
      });
    });

    expect(markNotificationsRead_IO).toHaveBeenCalledTimes(2);
    expect(markNotificationsRead_IO).toHaveBeenLastCalledWith(
      { newest_seen_at: '2026-10-24T10:00:00.000Z' },
      { silentBusinessError: true }
    );
  });

  it('invalidates the unread count without erasing newer unread arrivals', async () => {
    vi.mocked(markNotificationsRead_IO).mockResolvedValue({ marked: 2 });
    const client = makeTestQueryClient();
    client.setQueryData(queryKeys.notifications.unreadCount, {
      unread_count: 1,
    });
    const { result } = renderHook(() => useMarkNotificationsRead(), {
      wrapper: createQueryWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync({
        newest_seen_at: '2026-10-24T10:00:00.000Z',
      });
    });

    expect(client.getQueryData(queryKeys.notifications.unreadCount)).toEqual({
      unread_count: 1,
    });
    expect(
      client.getQueryState(queryKeys.notifications.unreadCount)?.isInvalidated
    ).toBe(true);
  });

  it('refreshes the notification list and count on native resume and disposes the listener', async () => {
    let listener: AppStateListener | undefined;
    const dispose = vi.fn();
    vi.mocked(onAppStateChange).mockImplementation(async next => {
      listener = next;
      return dispose;
    });
    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 2,
    });
    const client = makeTestQueryClient();
    client.setQueryData(queryKeys.notifications.recent, {
      notifications: [],
      unread_count: 0,
    });
    const { result, unmount } = renderHook(
      () => useUnreadNotificationsCount(),
      {
        wrapper: createQueryWrapper(client),
      }
    );
    await waitFor(() => expect(result.current.count).toBe(2));

    await act(async () => {
      listener?.({ isActive: false });
    });
    expect(
      client.getQueryState(queryKeys.notifications.recent)?.isInvalidated
    ).toBe(false);
    await act(async () => {
      listener?.({ isActive: true });
    });
    expect(
      client.getQueryState(queryKeys.notifications.recent)?.isInvalidated
    ).toBe(true);

    unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('refetches the appointment lists on native resume', async () => {
    let listener: AppStateListener | undefined;
    vi.mocked(onAppStateChange).mockImplementation(async next => {
      listener = next;
      return () => {};
    });
    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 2,
    });
    const client = makeTestQueryClient();
    client.setQueryData([...queryKeys.appointment.listAll, {}], {
      appointments: [],
      awaiting_me: [],
    });
    const { result } = renderHook(() => useUnreadNotificationsCount(), {
      wrapper: createQueryWrapper(client),
    });
    await waitFor(() => expect(result.current.count).toBe(2));
    const state = () =>
      client.getQueryState([...queryKeys.appointment.listAll, {}]);

    await act(async () => {
      listener?.({ isActive: false });
    });
    expect(state()?.isInvalidated).toBe(false);
    await act(async () => {
      listener?.({ isActive: true });
    });
    expect(state()?.isInvalidated).toBe(true);
  });

  it('invalidates the appointment lists when the unread count rises, not when it falls', async () => {
    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 1,
    });
    const client = makeTestQueryClient();
    const listKey = [...queryKeys.appointment.listAll, {}];
    client.setQueryData(listKey, { appointments: [], awaiting_me: [] });
    const { result } = renderHook(() => useUnreadNotificationsCount(), {
      wrapper: createQueryWrapper(client),
    });
    await waitFor(() => expect(result.current.count).toBe(1));
    // The first read is the baseline, not "a new notification".
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(false);

    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 3,
    });
    await act(async () => {
      await client.invalidateQueries({
        queryKey: queryKeys.notifications.unreadCount,
      });
    });
    await waitFor(() => expect(result.current.count).toBe(3));
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(true);

    client.setQueryData(listKey, { appointments: [], awaiting_me: [] });
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(false);
    vi.mocked(getUnreadNotificationsCount_IO).mockResolvedValue({
      unread_count: 0,
    });
    await act(async () => {
      await client.invalidateQueries({
        queryKey: queryKeys.notifications.unreadCount,
      });
    });
    await waitFor(() => expect(result.current.count).toBe(0));
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(false);
  });

  it('removes a native listener that finishes registering after unmount', async () => {
    let finishRegistration: ((dispose: () => void) => void) | undefined;
    const dispose = vi.fn();
    vi.mocked(onAppStateChange).mockImplementation(
      () =>
        new Promise(resolve => {
          finishRegistration = resolve;
        })
    );
    const { unmount } = renderHook(() => useUnreadNotificationsCount(), {
      wrapper: createQueryWrapper(makeTestQueryClient()),
    });
    unmount();

    await act(async () => finishRegistration?.(dispose));

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('refreshes the mounted recent list every minute and on focus despite the global focus opt-out', async () => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    vi.mocked(getRecentNotifications_IO).mockResolvedValue({
      notifications: [],
      unread_count: 0,
    });
    const client = makeTestQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: Infinity,
          refetchOnWindowFocus: false,
        },
      },
    });
    const { unmount } = renderHook(() => useRecentNotifications(), {
      wrapper: createQueryWrapper(client),
    });
    await act(async () => {});
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    await act(async () => focusManager.setFocused(false));
    await act(async () => focusManager.setFocused(true));
    expect(getRecentNotifications_IO).toHaveBeenCalledTimes(3);
    unmount();
  });
});
