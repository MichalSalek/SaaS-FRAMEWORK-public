import { queryOptions, useQuery } from '@tanstack/react-query';
import {
  FEATURE_FLAG_DEFAULTS,
  type FeatureFlagKey,
} from '@kernel/domain/feature-flags/feature-flags.config';
import type { ADMIN_DTO_API_V1 } from '@kernel/models/admin/admin.dto';
import { defineEndpoint } from '../http/io';
import { ENDPOINTS } from '../http/http.endpoints';
import { queryKeys } from '../http/queryKeys.factory';
import { backgroundQueryRetryOptions } from '../http/background-retry-policy';

// The canonical public feature-flag read, on the promise-first front door (`defineEndpoint`).
// Fail-soft (resolve {} on reject) lives in the `fetchPublicFlags` try/catch; see the DECISION in io.ts.
const getFeatureFlagsPublic_IO = defineEndpoint<
  ADMIN_DTO_API_V1['GET_FEATURE_FLAGS_PUBLIC']['REQUEST'],
  ADMIN_DTO_API_V1['GET_FEATURE_FLAGS_PUBLIC']['RESPONSE'],
  ADMIN_DTO_API_V1['GET_FEATURE_FLAGS_PUBLIC']['RESPONSE_ERROR']
>({
  url: ENDPOINTS.GET_FEATURE_FLAGS_PUBLIC,
  mode: 'get',
  errorFeedbackPolicy: 'background',
});

const STALE_MS = 5 * 60 * 1000;

// `Partial<Record<FeatureFlagKey, boolean>>` rather than `Record<string, boolean>`: the backend may
// return a subset of flags (legacy / new key drift), so the `key in flags` safety pattern below
// stays, and a caller typo fails at compile time against the FEATURE_FLAG_KEYS SSOT.
type FeatureFlagMap = Partial<Record<FeatureFlagKey, boolean>>;

interface PublicFlags {
  flags: FeatureFlagMap;
}

async function fetchPublicFlags(opts: {
  signal?: AbortSignal;
}): Promise<PublicFlags> {
  // Promise-first IO resolves with the UNWRAPPED response body (`response.data`
  // of the old callback) — here a `Record<string, boolean>` of flags. Errors are
  // allowed to reach TanStack Query so the explicit background retry policy can
  // distinguish connectivity from HTTP failures; the hook below still fails soft
  // to FEATURE_FLAG_DEFAULTS after the query settles in error.
  const flags = await getFeatureFlagsPublic_IO(
    undefined,
    opts.signal ? { signal: opts.signal } : undefined
  );
  return { flags: flags as FeatureFlagMap };
}

/**
 * Client-side public feature flag hook. Mirrors `getFeatureFlagServerSide` —
 * sources truth from the live backend, falls back to FEATURE_FLAG_DEFAULTS
 * when offline. Cached for 5 min via TanStack Query so the public footer
 * (rendered on every page) hits the network at most once per session.
 */
const publicFlagsQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.public.featureFlags,
    queryFn: ({ signal }) => fetchPublicFlags({ signal }),
    staleTime: STALE_MS,
    gcTime: 15 * 60_000,
    ...backgroundQueryRetryOptions,
  });

export function usePublicFeatureFlag(key: FeatureFlagKey): boolean {
  const { data } = useQuery(publicFlagsQueryOptions());
  // `data`, not `isError`: a failed background refetch (backend 429/503 at a traffic peak) keeps the
  // last live read, so flag-gated surfaces do not flip to the defaults; those apply only when there
  // has never been a successful read (same rule as usePublicFeatureFlagState).
  const flags: FeatureFlagMap = data?.flags ?? {};
  if (key in flags) {
    return flags[key] ?? FEATURE_FLAG_DEFAULTS[key];
  }
  return FEATURE_FLAG_DEFAULTS[key];
}

/**
 * True only while the first read of the public flags is actually in flight: a surface whose SHAPE
 * depends on a flag (the bottom tab bar) waits for it instead of drawing the default and redrawing.
 * An offline (paused) or failed read ends the wait: the flags then fall back to their defaults.
 */
export function usePublicFeatureFlagsPending(): boolean {
  const { isPending, fetchStatus } = useQuery(publicFlagsQueryOptions());
  return isPending && fetchStatus === 'fetching';
}

/** Where a flag value comes from: the live backend read, a read still in flight, or no read. */
export type PublicFeatureFlagStatus = 'live' | 'pending' | 'unavailable';

export interface PublicFeatureFlagState {
  enabled: boolean;
  status: PublicFeatureFlagStatus;
}

/**
 * The flag together with how much it can be trusted. `live` is the last successful read, `pending`
 * the first read in flight (retries included), `unavailable` a failed or offline first read; in the
 * last two `enabled` is the kernel default, so a page gate decides with its own server value
 * instead (FeatureFlagGate).
 */
export function usePublicFeatureFlagState(
  key: FeatureFlagKey
): PublicFeatureFlagState {
  const { data, isPending, fetchStatus } = useQuery(publicFlagsQueryOptions());
  // `data`, not `isSuccess`: a failed background refetch flips the status to error but keeps the
  // last live read, which is still fresher than the server value of an ISR page.
  if (data !== undefined) {
    const flags: FeatureFlagMap = data.flags;
    return {
      enabled:
        key in flags
          ? (flags[key] ?? FEATURE_FLAG_DEFAULTS[key])
          : FEATURE_FLAG_DEFAULTS[key],
      status: 'live',
    };
  }
  return {
    enabled: FEATURE_FLAG_DEFAULTS[key],
    status: isPending && fetchStatus === 'fetching' ? 'pending' : 'unavailable',
  };
}
