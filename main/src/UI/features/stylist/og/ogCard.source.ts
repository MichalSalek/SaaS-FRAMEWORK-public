import { ROUTES_API } from '@kernel/domain/routing/routing.config';
import type { StylistOgData } from './ogCard.builders';

/**
 * Where the OG card data came from. `unavailable` (429, 5xx, timeout, network) is not `missing`
 * (the backend answered: no such public profile), and the two are cached differently below.
 */
export type StylistOgSource =
  | { kind: 'found'; data: StylistOgData }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

const OG_BACKEND_TIMEOUT_MS = 4000;

/**
 * DECISION: a card built without profile data because the backend did not answer is `no-store`.
 * It used to carry the same `s-maxage=600, stale-while-revalidate=1800` as a real card, so one
 * backend blip pinned the generic card at the CDN as this stylist's share image for up to 40
 * minutes. A profile that does not exist keeps the cached generic card. Pinned by
 * ogCard.source.test.ts.
 */
export const ogCacheControl = (kind: StylistOgSource['kind']): string =>
  kind === 'unavailable'
    ? 'no-store'
    : 'public, s-maxage=600, stale-while-revalidate=1800';

export async function fetchStylistOgSource(
  backendUrl: string,
  identifier: string
): Promise<StylistOgSource> {
  if (!backendUrl) {
    return { kind: 'unavailable' };
  }

  try {
    // DECISION: see main/src/pages/stylist/[identifier].tsx (GET_PUBLIC_PROFILE is a GET query with
    // `identifier` in the query string; POST+JSON got 405 and every OG card silently degraded).
    const url = `${backendUrl}${ROUTES_API.ACCOUNT_GET_PUBLIC_PROFILE}?identifier=${encodeURIComponent(identifier)}`;
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(OG_BACKEND_TIMEOUT_MS),
    });

    if (res.status === 429 || res.status >= 500) {
      return { kind: 'unavailable' };
    }
    if (!res.ok) {
      return { kind: 'missing' };
    }

    const json = (await res.json()) as {
      data?: {
        account: {
          display_name: string | null;
          address_city: string | null;
          avatar_url: string | null;
          brand_accent_color?: string | null;
        };
      };
    };

    if (!json.data?.account) {
      return { kind: 'missing' };
    }

    return {
      kind: 'found',
      data: {
        display_name: json.data.account.display_name,
        address_city: json.data.account.address_city,
        avatar_url: json.data.account.avatar_url,
        // Already plan-masked by the backend; resolveOgTheme validates the hex.
        brand_accent_color: json.data.account.brand_accent_color ?? null,
      },
    };
  } catch {
    // Timeout, network failure or an unreadable body: the backend did not answer.
    return { kind: 'unavailable' };
  }
}
