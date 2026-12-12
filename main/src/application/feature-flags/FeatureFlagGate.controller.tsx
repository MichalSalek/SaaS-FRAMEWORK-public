import { useEffect, type ReactNode } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import type { FeatureFlagKey } from '@kernel/domain/feature-flags/feature-flags.config';
import { usePublicFeatureFlagState } from './client-feature-flags';

interface FeatureFlagGateProps {
  flag: FeatureFlagKey;
  /** The flag as getStaticProps read it (ISR, up to its revalidate window old). */
  serverEnabled: boolean;
  /** Shown while the flag is off, e.g. a "coming soon" teaser. */
  off?: ReactNode;
  /** Where to send the visitor while the flag is off, when there is no `off` content. */
  offRedirectTo?: string;
  children: ReactNode;
}

// DECISION: a static (ISR) page gated by a runtime flag always renders and decides in the browser.
// getStaticProps never returns notFound or a redirect because of a flag: a notFound lands in
// prerender-manifest notFoundRoutes per locale, and on production /en and /de of the calendar
// kept answering 404 after the flag went ON (2026-12-07); Next rejects a redirect at prerender.
// The server value only shapes the first render: the live public read wins as soon as it lands,
// so an admin toggle applies on the next page refresh (owner rule: flags are runtime), bounded by
// the backend's 60 s flag cache, not by ISR. While the read is in flight a page the server saw ON
// renders at once (blog HTML, LCP and crawlers unchanged) and one it saw OFF renders a noindex
// and its `off` content if any, never redirecting before the read; a failed or offline read falls back to the server value.
export function FeatureFlagGate({
  flag,
  serverEnabled,
  off,
  offRedirectTo,
  children,
}: FeatureFlagGateProps) {
  const { enabled, status } = usePublicFeatureFlagState(flag);
  const decided =
    status === 'live'
      ? enabled
      : status === 'unavailable' || serverEnabled
        ? serverEnabled
        : null;
  if (decided === null) {
    // Server HTML of a page built while the flag was off: nothing to index. The `off` content (a
    // teaser) calls no flagged API, so it shows at once; a redirect waits for the live read.
    return (
      <>
        <NoIndex />
        {off ?? null}
      </>
    );
  }
  if (decided) {
    return <>{children}</>;
  }
  return <FeatureOff off={off} redirectTo={offRedirectTo} />;
}

function FeatureOff({
  off,
  redirectTo,
}: {
  off: ReactNode | undefined;
  redirectTo: string | undefined;
}) {
  const router = useRouter();
  const redirect = off === undefined ? redirectTo : undefined;
  useEffect(() => {
    if (redirect !== undefined) {
      void router.replace(redirect);
    }
  }, [router, redirect]);
  return (
    <>
      <NoIndex />
      {off ?? null}
    </>
  );
}

function NoIndex() {
  return (
    <Head>
      <meta name='robots' content='noindex' key='robots' />
    </Head>
  );
}
