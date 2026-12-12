// The stylist's removed / declined clients and the way back.
// useRemovedClients — GET pairing/removed-clients (the collapsed section on „Twoje klientki”).
// useRestoreRemovedClient — POST pairing/restore-client (REVOKED by the stylist -> ACTIVE).
// Stack: TQ v5, unified promise-first IO.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  pairingClientRestore,
  pairingGetRemovedClients,
} from '../../../../../domain/pairing/pairingIO.possibilities.api';
import { queryKeys } from '../../../../../application/http/queryKeys.factory';

export function useRemovedClients(enabled = true) {
  return useQuery({
    queryKey: queryKeys.pairing.removedClients,
    queryFn: ({ signal }) => pairingGetRemovedClients(undefined, { signal }),
    enabled,
    staleTime: 30_000,
  });
}

export function useRestoreRemovedClient() {
  const queryClient = useQueryClient();
  return useMutation({
    // The caller owns business 4xx feedback (a plan-cap answer opens the shared upgrade dialog,
    // as ACCEPT of a request does); transport and server errors keep the interceptor feedback.
    mutationFn: (input: { pair_id: string }) =>
      pairingClientRestore(input, {
        successFeedback: 'screen',
        silentBusinessError: true,
      }),
    meta: { suppressGlobalError: true },
    onError: () => {
      // A refused restore may mean the row changed under her: show the current list.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pairing.removedClients,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pairing.removedClients,
      });
      // The client is ACTIVE again: the clients list, the waiting requests, the dashboard feed and
      // the client-limit bar (usage stats) must be recomputed.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pairing.pairs,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pairing.pendingRequests,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.account.dashboardFeed,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.account.usageStats,
      });
    },
  });
}
