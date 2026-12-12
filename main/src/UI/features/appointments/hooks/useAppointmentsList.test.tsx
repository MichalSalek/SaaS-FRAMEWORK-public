import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { makeTestQueryClient } from '../../../../test-utils/renderWithProviders';
import {
  useAppointmentsRange,
  useClientAppointmentWindows,
  useClientAppointments,
} from './useAppointmentsList';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock(
  '../../../../domain/appointment/appointmentIO.possibilities.api',
  () => ({
    listAppointments_IO: mocks.list,
  })
);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={makeTestQueryClient()}>
    {children}
  </QueryClientProvider>
);

const answer = (id: string) => ({
  appointments: [{ id }],
  awaiting_me: [],
});

beforeEach(() => {
  mocks.list.mockReset();
});

describe('list reads refetch on window focus', () => {
  it('asks for it on the range, the client card list and every client window', async () => {
    mocks.list.mockResolvedValue(answer('a'));
    const client = makeTestQueryClient();
    const scoped = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({
        range: useAppointmentsRange({ from: 'r1', to: 'r2' }, true),
        card: useClientAppointments('client-1', true),
        windows: useClientAppointmentWindows({
          anchor: new Date('2026-12-07T00:00:00.000Z'),
          direction: 'future',
          count: 1,
          enabled: true,
        }),
      }),
      { wrapper: scoped }
    );
    await waitFor(() => expect(result.current.windows.hasData).toBe(true));
    const queries = client
      .getQueryCache()
      .findAll({ queryKey: ['appointment', 'list'] });
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query.observers).toHaveLength(1);
      expect(query.observers[0]?.options.refetchOnWindowFocus).toBe(true);
    }
  });
});

describe('useAppointmentsRange', () => {
  it('says the data is the previous window while the next month loads', async () => {
    let release: (value: unknown) => void = () => undefined;
    mocks.list.mockImplementationOnce(() => Promise.resolve(answer('a')));
    mocks.list.mockImplementationOnce(
      () => new Promise(resolve => (release = resolve))
    );
    const { result, rerender } = renderHook(
      ({ from }: { from: string }) =>
        useAppointmentsRange({ from, to: `${from}x` }, true),
      { wrapper, initialProps: { from: 'm1' } }
    );
    await waitFor(() => expect(result.current.hasData).toBe(true));
    expect(result.current.isPlaceholderData).toBe(false);

    rerender({ from: 'm2' });
    expect(result.current.hasData).toBe(true);
    expect(result.current.isPlaceholderData).toBe(true);

    release(answer('b'));
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));
  });
});

describe('useClientAppointmentWindows', () => {
  it('keeps "loading" for the first window and reports further windows as "loading more"', async () => {
    let release: (value: unknown) => void = () => undefined;
    mocks.list.mockImplementationOnce(() => Promise.resolve(answer('a')));
    mocks.list.mockImplementationOnce(
      () => new Promise(resolve => (release = resolve))
    );
    const anchor = new Date('2026-12-07T00:00:00.000Z');
    const { result, rerender } = renderHook(
      ({ count }: { count: number }) =>
        useClientAppointmentWindows({
          anchor,
          direction: 'future',
          count,
          enabled: true,
        }),
      { wrapper, initialProps: { count: 1 } }
    );
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.hasData).toBe(true));
    expect(result.current.isLoading).toBe(false);

    rerender({ count: 2 });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isLoadingMore).toBe(true);
    expect(result.current.appointments).toHaveLength(1);

    release(answer('b'));
    await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
    expect(result.current.appointments).toHaveLength(2);
  });

  it('reports a failed extra window as a "more" error and retries only that window', async () => {
    mocks.list.mockImplementation(({ from }: { from: string }) =>
      from.startsWith('2026-12-07')
        ? Promise.resolve(answer('a'))
        : Promise.reject(new Error('down'))
    );
    const anchor = new Date('2026-12-07T00:00:00.000Z');
    const { result } = renderHook(
      () =>
        useClientAppointmentWindows({
          anchor,
          direction: 'future',
          count: 2,
          enabled: true,
        }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.isErrorMore).toBe(true));
    expect(result.current.appointments).toHaveLength(1);
    const calls = mocks.list.mock.calls.length;
    await result.current.retryMore();
    expect(mocks.list.mock.calls.length).toBe(calls + 1);
  });
});
