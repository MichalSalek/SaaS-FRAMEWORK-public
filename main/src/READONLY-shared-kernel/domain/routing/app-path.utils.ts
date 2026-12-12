import { I18N_CONFIG } from '../i18n/i18n.config';
import { ROUTES_FRONT_APP } from './routing.config';

/**
 * Locale-prefix helpers for FRONT paths (Next.js Pages Router i18n: the default
 * locale is served UNPREFIXED, every other locale under `/<locale>/…`).
 *
 * DECISION: the post-login return path carries a locale prefix (`/en/app`, `/de/app`), so EVERY "is
 * this an app path" allowlist must understand it: backend `native-oauth-start` (callbackURL), the
 * front deep-link listener (`native-deeplink-listener.ts`) and the native wrapper (its own copy in
 * `native-wrapper/src/lib/deeplink.ts`, it cannot import the kernel). One definition here, so
 * `/en/app` is never outside /app in one place and inside in another. Segment-aware: `/apple` is not
 * an app path.
 */

const LOCALE_SEGMENT_RE = new RegExp(
  `^/(${I18N_CONFIG.locales.join('|')})(?=/|$)`
);

/** Strips a leading known-locale segment: `/en/app?x` → `/app?x`, `/app` → `/app`. */
export const stripLocalePrefix = (path: string): string =>
  path.replace(LOCALE_SEGMENT_RE, '') || '/';

/** Leading known-locale segment of a path, or null when unprefixed (default locale). */
export const readLocalePrefix = (
  path: string
): (typeof I18N_CONFIG.locales)[number] | null => {
  const match = LOCALE_SEGMENT_RE.exec(path);
  const segment = match?.[1];
  return (I18N_CONFIG.locales as readonly string[]).includes(segment ?? '')
    ? (segment as (typeof I18N_CONFIG.locales)[number])
    : null;
};

/** `/app` or under `/app/`, with or without a leading locale segment. */
export const isAppZonePath = (pathname: string): boolean => {
  const bare = stripLocalePrefix(pathname);
  return (
    bare === ROUTES_FRONT_APP.APP || bare.startsWith(`${ROUTES_FRONT_APP.APP}/`)
  );
};

const NON_PAGE_PATH_RE = /^\/(api|_next|dev)(\/|$)/;

/**
 * True when an https path on the site host is a human-facing PAGE the WebView may land on.
 *
 * DECISION: mirrors the native wrapper's claim of the whole site as App Links
 * (`native-wrapper/src/lib/deeplink.ts` isSitePage and `MainActivity.isSitePage`; the wrapper cannot
 * import the kernel). Not a page: `/api`, `/_next`, `/dev` (segment-aware, so `/apiary` is a page) and
 * any path whose last segment has a dot (`/sitemap.xml`, `/apple-touch-icon.png`). Keep the three
 * copies identical; the same exclusions are in `.well-known/assetlinks.json` (dynamic app links).
 */
export const isNativeSitePagePath = (pathname: string): boolean =>
  !NON_PAGE_PATH_RE.test(pathname) &&
  !(pathname.split('/').pop() ?? '').includes('.');
