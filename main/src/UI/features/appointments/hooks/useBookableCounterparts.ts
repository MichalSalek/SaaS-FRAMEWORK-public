// Who an appointment can be booked with: the caller's ACTIVE pairs, read from the same paired list
// the clients screen uses (no second query). A stylist books her clients (counterpart = user id); a
// client books her stylists (counterpart = stylist account id). Inactive counterparts and stylists
// reached only through a salon (no pair of her own) cannot be booked.

import { useMemo } from 'react';
import {
  isPairedClient,
  isPairedStylist,
} from '../../../../domain/pairing/pairing.types';
import { usePairedList } from '../../shared/pairing/hooks/usePairedList';

export interface BookableCounterpart {
  /** ClientStylistPair.id (the conversation key). */
  pairId: string;
  /** What `counterpart_id` of APPOINTMENT_CREATE carries. */
  counterpartId: string;
  name: string;
  avatarUrl: string | null;
}

export function useBookableCounterparts(side: 'STYLIST' | 'CLIENT') {
  const {
    pairs,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchNextPageError,
  } = usePairedList();
  const options = useMemo<BookableCounterpart[]>(() => {
    if (side === 'STYLIST') {
      return pairs
        .filter(isPairedClient)
        .filter(pair => !pair.counterpart_inactive)
        .map(pair => ({
          pairId: pair.id,
          counterpartId: pair.user_id,
          name: pair.name,
          avatarUrl: null,
        }));
    }
    return pairs
      .filter(isPairedStylist)
      .filter(pair => !pair.counterpart_inactive)
      .map(pair => ({
        pairId: pair.id,
        counterpartId: pair.account_id,
        name: pair.display_name || pair.business_name || '',
        avatarUrl: pair.avatar_url,
      }));
  }, [pairs, side]);
  // The paired list is read page by page to the end: until then a pair may simply not have arrived
  // yet, so "loading" covers the pages still coming (a failed page stops it, see useFetchRemainingPages).
  const stillLoading = isLoading || (hasNextPage && !isFetchNextPageError);
  return { options, isLoading: stillLoading, isError, refetch };
}
