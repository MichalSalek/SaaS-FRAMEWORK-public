import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { queryKeys } from '../../../../../application/http/queryKeys.factory';
import {
  createQueryWrapper,
  makeTestQueryClient,
} from '../../../../../test-utils/renderWithProviders';
import { mswServer } from '../../../../../test-utils/msw/server';
import {
  useRemovedClients,
  useRestoreRemovedClient,
} from './useRemovedClients';

const LIST_URL = '*/api/v1/pairing/removed-clients';
const RESTORE_URL = '*/api/v1/pairing/restore-client';
const client = {
  pair_id: 'pair-1',
  client_user_id: 'client-1',
  name: 'Ania',
  avatar_url: null,
  revoked_at: '2026-12-01T10:00:00.000Z',
};

describe('useRemovedClients', () => {
  it('reads the removed clients list', async () => {
    mswServer.use(
      http.get(LIST_URL, () =>
        HttpResponse.json({
          event: 'REMOVED_CLIENTS_FETCHED',
          data: { clients: [client] },
        })
      )
    );
    const { result } = renderHook(() => useRemovedClients(), {
      wrapper: createQueryWrapper(makeTestQueryClient()),
    });

    await waitFor(() => expect(result.current.data?.clients).toHaveLength(1));
    expect(result.current.data?.clients[0]?.name).toBe('Ania');
  });
});

describe('useRestoreRemovedClient', () => {
  it('posts the pair id and invalidates the removed list, pairs and pending requests', async () => {
    let body: unknown;
    mswServer.use(
      http.post(RESTORE_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          event: 'PAIRING_CLIENT_RESTORED',
          data: { success: true },
        });
      })
    );
    const queryClient = makeTestQueryClient();
    const keys = [
      queryKeys.pairing.removedClients,
      queryKeys.pairing.pairs,
      queryKeys.pairing.pendingRequests,
    ];
    for (const key of keys) {
      queryClient.setQueryData(key, {});
    }
    const { result } = renderHook(() => useRestoreRemovedClient(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ pair_id: 'pair-1' });
    });

    expect(body).toEqual({ pair_id: 'pair-1' });
    for (const key of keys) {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    }
  });
});
