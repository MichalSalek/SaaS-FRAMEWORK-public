import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useUnreadMessagesCount } from './useConversations';

const read = vi.hoisted(() => vi.fn());
vi.mock(
  '../../../../../domain/messaging/messagingIO.possibilities.api',
  () => ({
    getConversations_IO: read,
  })
);

describe('drawer message count', () => {
  it('waits for opening and reads again on a rapid reopen', async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    );
    read
      .mockResolvedValueOnce({ unread_count: 4 })
      .mockResolvedValueOnce({ unread_count: 2 });
    const view = renderHook(
      ({ open }) => useUnreadMessagesCount({ drawerOpen: open }),
      { wrapper, initialProps: { open: false } }
    );
    expect(read).not.toHaveBeenCalled();
    view.rerender({ open: true });
    await waitFor(() => expect(view.result.current).toBe(4));
    view.rerender({ open: false });
    expect(read).toHaveBeenCalledTimes(1);
    view.rerender({ open: true });
    await waitFor(() => expect(view.result.current).toBe(2));
    expect(read).toHaveBeenCalledTimes(2);
    view.unmount();
    cache.clear();
  });
});
