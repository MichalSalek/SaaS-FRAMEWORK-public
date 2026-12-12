import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessageThread_IO } from '../../../../domain/messaging/messagingIO.possibilities.api';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import { OLDER_WINDOWS_REFRESH_MS, useMessageThread } from './useMessageThread';

vi.mock('../../../../domain/messaging/messagingIO.possibilities.api', () => ({
  getMessageThread_IO: vi.fn(),
}));

const meta = {
  pair_id: 'pair',
  status: 'ACTIVE' as const,
  counterpart_name: 'Client',
  counterpart_avatar_url: null,
  viewer_side: 'STYLIST' as const,
  can_send: true,
  hidden_at: null,
};
const text = (id: string, day: string) => ({
  id,
  sender_type: 'CLIENT' as const,
  content: id,
  created_at: `2026-01-${day}T00:00:00Z`,
  kind: 'TEXT' as const,
  revision: 1,
});

describe('older windows refresh on a slower clock than the live window', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('polls only the live window until the interval passes, then refreshes every loaded window once', async () => {
    const live = text('live', '03');
    const older = text('older', '01');
    const latest = {
      meta,
      messages: [live],
      next_cursor: 'older-window',
      read_through: live.created_at,
    };
    const read = vi.mocked(getMessageThread_IO);
    read.mockReset();
    read.mockImplementation(async input =>
      input?.cursor !== undefined
        ? { meta, messages: [older], next_cursor: null }
        : latest
    );
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useMessageThread('pair'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    await act(async () => {
      await result.current.loadOlder();
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(read).toHaveBeenCalledTimes(2);
    const poll = async (): Promise<void> => {
      await act(async () => {
        await client.refetchQueries({
          queryKey: queryKeys.messaging.thread('pair'),
        });
      });
    };

    // Four polls inside the interval: one request each, the older message stays on screen.
    for (let i = 0; i < 4; i++) {
      now += 15_000;
      await poll();
    }
    expect(read).toHaveBeenCalledTimes(6);
    expect(result.current.messages.map(item => item.id)).toEqual([
      'older',
      'live',
    ]);

    // The interval has passed: this poll also refreshes the loaded window, the next one does not.
    now += OLDER_WINDOWS_REFRESH_MS;
    await poll();
    expect(read).toHaveBeenCalledTimes(8);
    now += 15_000;
    await poll();
    expect(read).toHaveBeenCalledTimes(9);
    unmount();
    client.clear();
  });
});

describe('loaded thread windows', () => {
  it('refreshes permission-masked media on an older page without dropping history or requiring a new revision', async () => {
    const current = {
      id: 'text',
      sender_type: 'CLIENT' as const,
      content: 'Hello',
      created_at: '2026-01-02T00:00:00Z',
      kind: 'TEXT' as const,
      revision: 1,
    };
    const oldCard = {
      id: 'card',
      sender_type: 'CLIENT' as const,
      content: 'Shared session',
      created_at: '2026-01-01T00:00:00Z',
      kind: 'SESSION_SUBMITTED' as const,
      revision: 1,
      session_id: 'session',
      session_preview: {
        thumbnails: ['https://example.test/photo'],
        remaining_count: 0,
      },
    };
    const latest = {
      meta,
      messages: [current],
      next_cursor: 'older-window',
      read_through: current.created_at,
    };
    const read = vi.mocked(getMessageThread_IO);
    read
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce({ meta, messages: [oldCard], next_cursor: null });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useMessageThread('pair'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    await act(async () => {
      await result.current.loadOlder();
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    read.mockResolvedValueOnce(latest).mockResolvedValueOnce({
      meta,
      messages: [{ ...oldCard, session_id: null, session_preview: null }],
      next_cursor: null,
    });
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() =>
      expect(
        result.current.messages.find(item => item.id === 'card')
          ?.session_preview
      ).toBeNull()
    );
    expect(result.current.messages.map(item => item.id)).toEqual([
      'card',
      'text',
    ]);
    expect(result.current.readThrough).toBe(current.created_at);
    expect(read).toHaveBeenCalledTimes(4);
    unmount();
    client.clear();
  });
});
