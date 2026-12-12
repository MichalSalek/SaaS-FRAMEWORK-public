import { useEffect, useMemo, useRef, useState } from 'react';
import {
  checkedDocumentCredentials,
  currentCredentialsMatch,
} from '../../../../application/auth/document-credentials';
import { STYLIST_FAVORITE_PAGE_SIZE } from '@kernel/domain/favorites/favorite.contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getStylistFavoriteIds_IO } from '../../../../domain/favorites/favoriteIO.possibilities.api';
import { queryKeys } from '../../../../application/http/queryKeys.factory';
import { useToggleFavorite } from '../../shared/favorites/hooks/useToggleFavorite';
import { useFetchRemainingPages } from '../../shared/gallery/hooks/useFetchRemainingPages';

type Options = {
  viewer: string | undefined;
  stylist: string;
  records: ReadonlyArray<{ gallery_record_id: string }>;
  completePortfolio: boolean;
  ready: boolean;
};

export function useStylistFavoriteIds({
  viewer,
  stylist,
  records,
  completePortfolio,
  ready,
}: Options) {
  const subset = useMemo(
    () =>
      completePortfolio || records.length > STYLIST_FAVORITE_PAGE_SIZE
        ? undefined
        : records.map(row => row.gallery_record_id).sort(),
    [completePortfolio, records]
  );
  const enabled = Boolean(viewer && ready && subset?.length !== 0);
  const query = useInfiniteQuery({
    queryKey: queryKeys.favorite.stylistRecordIds(
      viewer ?? '',
      stylist,
      subset
    ),
    queryFn: ({ pageParam, signal }) =>
      getStylistFavoriteIds_IO(
        {
          stylist_account_id: stylist,
          ...(subset ? { record_ids: subset } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal }
      ),
    enabled,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next_cursor ?? undefined,
    staleTime: 60_000,
  });
  useFetchRemainingPages(enabled, query);
  const server = useMemo(
    () => new Set(query.data?.pages.flatMap(p => p.gallery_record_ids)),
    [query.data]
  );
  const favoritesComplete = Boolean(
    ready && (subset?.length === 0 || (query.isSuccess && !query.hasNextPage))
  );
  const { mutateAsync } = useToggleFavorite();
  const [overrides, setOverrides] = useState(() => new Map<string, boolean>());
  const favoritedIds = useMemo(() => {
    const set = new Set(server);
    for (const [id, liked] of overrides) {
      if (liked) {
        set.add(id);
      } else {
        set.delete(id);
      }
    }
    return set;
  }, [server, overrides]);
  const latest = useRef(favoritedIds);
  latest.current = favoritedIds;
  const pending = useRef(new Map<string, Promise<void>>());
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  // DECISION: only a completed read confirms a negative heart. A later page error
  // keeps known positives usable and exposes a retry for the still-unknown photos.
  const isFavoriteResolved = (id: string) =>
    Boolean(
      viewer && (favoritesComplete || server.has(id) || overrides.has(id))
    );
  function handleToggleFavorite(id: string) {
    if (!isFavoriteResolved(id)) {
      return;
    }
    const identity = checkedDocumentCredentials();
    if (!identity) {
      return;
    }
    const wasLiked = latest.current.has(id);
    const next = new Set(latest.current);
    if (wasLiked) {
      next.delete(id);
    } else {
      next.add(id);
    }
    latest.current = next;
    setOverrides(prev => new Map(prev).set(id, !wasLiked));
    // The newest intention wins even when the first network request stalls. Other
    // photos proceed concurrently. Navigation may unmount the gallery while a same-session
    // write remains queued. Only a credential change cancels the old identity's write.
    const request = (pending.current.get(id) ?? Promise.resolve())
      .then(async () => {
        if (currentCredentialsMatch(identity)) {
          await mutateAsync({ gallery_record_id: id, isFavorited: wasLiked });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (pending.current.get(id) !== request) {
          return;
        }
        pending.current.delete(id);
        if (active.current) {
          setOverrides(prev => {
            const result = new Map(prev);
            result.delete(id);
            return result;
          });
        }
      });
    pending.current.set(id, request);
  }
  return {
    favoritedIds,
    favoritesComplete,
    isFavoriteResolved,
    handleToggleFavorite,
    favoritesFailed: enabled && query.isError && !query.isFetching,
    retryFavorites: () => {
      if (query.isFetchNextPageError) {
        void query.fetchNextPage();
      } else {
        void query.refetch();
      }
    },
    isRetryingFavorites: query.isFetching,
  };
}
