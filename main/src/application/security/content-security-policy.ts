// Content-Security-Policy directives, shared by src/proxy.ts (the response header on every proxied
// route) and src/pages/_document.tsx (a <meta> policy on the locale roots, which bypass the proxy).

import { ZERO_FLASH_SCRIPT_CSP_HASH } from '../client-device-storage/zero-flash-script';
import { CONSENT_DEFAULT_SCRIPT_CSP_HASH } from '../analytics/consent-default-script';
import { buildBackendBaseUrl } from '../environment/backend-url';
import type { PlaygroundFramePolicy } from './playground-frame.policy';

export const buildCspDirectives = ({
  isDev,
  nonce,
  backendUrl,
  framePolicy,
}: {
  isDev: boolean;
  nonce: string;
  backendUrl: string;
  framePolicy: PlaygroundFramePolicy;
}): string[] => [
  "default-src 'self'",
  // DECISION: two script-src modes by render style (see the JSDoc of proxy()). DEV is dynamic: nonce
  // + 'strict-dynamic' works, Fast Refresh needs 'unsafe-eval'. PROD-mode is SSG: no per-request
  // nonce exists in the build-time _document, and nonce + 'strict-dynamic' would block ALL chunks
  // ('strict-dynamic' disables 'self'/host allowlists), i.e. zero hydration. So: 'self' (chunks) +
  // hashes of the two inline scripts (ZERO_FLASH, CONSENT_DEFAULT) + js.stripe.com + the measured
  // host list below. No 'unsafe-inline', so arbitrary inline injection stays blocked.
  isDev
    ? [
        "script-src 'self'",
        `'nonce-${nonce}'`,
        "'strict-dynamic'",
        "'unsafe-inline'", // CSP2 fallback (ignored when nonce honored)
        "'unsafe-eval'", // React Fast Refresh / HMR (dev only)
        'https://js.stripe.com',
        // Cloudflare Turnstile (form anti-spam). Listed explicitly even though
        // strict-dynamic/'https:' would let it through: do not rely on broad fallbacks that may
        // go away.
        'https://challenges.cloudflare.com',
        'https:',
      ].join(' ')
    : [
        "script-src 'self'",
        ZERO_FLASH_SCRIPT_CSP_HASH,
        CONSENT_DEFAULT_SCRIPT_CSP_HASH,
        'https://js.stripe.com',
        // Stripe's own CSP guidance lists its versioned script subdomains too.
        'https://*.js.stripe.com',
        'https://challenges.cloudflare.com',
        // DECISION: a measured host list, NOT 'https:'. A stored XSS on the public profile (fixed at
        // the source) showed that 'https:' turns any markup injection into `<script src=https://
        // attacker>` and, with the token in localStorage, into account takeover. Scripts on prod
        // come only from our origin, www.googletagmanager.com and www/scripts.clarity.ms. ADDING A VENDOR IN GTM THAT LOADS A SCRIPT = ADD ITS HOST HERE,
        // or it is silently blocked. PostHog is same-origin (/ingest).
        'https://www.googletagmanager.com',
        'https://*.clarity.ms',
      ].join(' '),
  // Sonner toasts inject runtime <style> tags. Hash-based migration is
  // a separate task; leaving unsafe-inline is acceptable
  // because style injection has lower exploit value than script injection.
  // No Google Fonts in style-src/font-src: next/font self-hosts WOFF2 and injects the CSS inline.
  "style-src 'self' 'unsafe-inline'",
  // GTM + GA4 + Microsoft Clarity pixel/beacon (analytics opt-OUT through GTM).
  "img-src 'self' data: blob: https://res.cloudinary.com https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://region1.google-analytics.com https://www.clarity.ms https://*.clarity.ms",
  "font-src 'self' data:",
  [
    "connect-src 'self'",
    backendUrl,
    'https://api.stripe.com',
    // Stripe Radar/fraud (m.stripe.network/out.js) + metrics beacon (m.stripe.com)
    'https://m.stripe.com',
    'https://m.stripe.network',
    'https://api.cloudinary.com',
    'https://res.cloudinary.com',
    'https://api.ipify.org',
    // GTM + GA4 + Microsoft Clarity ingestion (analytics opt-OUT through GTM).
    // PostHog is not listed: it goes same-origin through /ingest (connect-src 'self').
    'https://www.googletagmanager.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://region1.google-analytics.com',
    'https://www.clarity.ms',
    'https://*.clarity.ms',
  ]
    .filter(Boolean)
    .join(' '),
  // js.stripe.com + *.js.stripe.com (the Payment Element loads frames on subdomains, required by
  // Stripe's official CSP) + hooks.stripe.com (3DS) + m.stripe.network (Radar fraud).
  // challenges.cloudflare.com = the Turnstile widget iframe (frame-src has no broad 'https:', so
  // without this entry the widget would be blocked).
  `frame-src ${framePolicy.canEmbedSelf ? "'self' " : ''}https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://m.stripe.network https://www.googletagmanager.com https://challenges.cloudflare.com`,
  // PostHog SDK/replay stay same-origin through /ingest; only a blob worker for replay is needed.
  "worker-src 'self' blob:",
  // DECISION: in production nothing frames this app. On DEVELOPMENT and STAGING the owner-vote
  // playground frames live routes from the same origin (rationale in playground-frame.policy.ts).
  // CSP frame-ancestors takes precedence over the static X-Frame-Options.
  `frame-ancestors ${framePolicy.canBeEmbeddedBySelf ? "'self'" : "'none'"}`,
  "base-uri 'self'",
  // No form posts anywhere but our own origin (every form submits through fetch; Stripe 3DS
  // returns by a navigation, not a form post).
  "form-action 'self'",
  "object-src 'none'",
];

/**
 * The policy for the locale roots (`/`, `/pl`, `/en`, `/de`) as a `<meta http-equiv>` tag. Those
 * pages bypass src/proxy.ts, so they get no CSP header (DECISION at `headers()` in
 * next.config.mjs). It is the production header policy minus `frame-ancestors`, which a meta policy
 * ignores; X-Frame-Options DENY from next.config.mjs covers framing there. Production-mode builds
 * only: the pages are SSG, so the hash-based `script-src` matches the header exactly.
 */
export const buildLocaleRootMetaCsp = (
  framePolicy: PlaygroundFramePolicy
): string =>
  buildCspDirectives({
    isDev: false,
    nonce: '',
    backendUrl: buildBackendBaseUrl(),
    framePolicy,
  })
    .filter(directive => !directive.startsWith('frame-ancestors'))
    .join('; ');
