import type { GetStaticPropsContext } from 'next';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { getI18nMessages } from '../../../application/i18n/i18n.loader';
import { getFeatureFlagServerSide } from '../../../application/feature-flags/server-feature-flags';
import { FeatureFlagGate } from '../../../application/feature-flags/FeatureFlagGate.controller';
import { ExplorePageComposition } from '../../../UI/features/explore/ExplorePage.composition';
import { ExploreTeaserComposition } from '../../../UI/features/explore/ExploreTeaser.composition';

interface ExplorePageRouteProps {
  exploreEnabled: boolean;
}

export default function ExplorePageRoute({
  exploreEnabled,
}: ExplorePageRouteProps) {
  // The teaser is chosen BEFORE the feed composition mounts, so the feed hooks never call the
  // API that 404s while the flag is off.
  return (
    <FeatureFlagGate
      flag={FEATURE_FLAG_KEYS.EXPLORE_ENABLED}
      serverEnabled={exploreEnabled}
      off={<ExploreTeaserComposition />}>
      <ExplorePageComposition />
    </FeatureFlagGate>
  );
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  // EXPLORE_ENABLED (kernel default OFF) only seeds the first render; FeatureFlagGate swaps the
  // teaser and the feed with the live flag (DECISION in FeatureFlagGate.controller.tsx).
  // DECISION: while OFF the route renders a "coming soon" teaser instead of a 404
  // (the feed is announced to clients and stylists; the backend guard and API are unchanged).
  const exploreEnabled = await getFeatureFlagServerSide(
    FEATURE_FLAG_KEYS.EXPLORE_ENABLED
  );

  const messages = await getI18nMessages(locale || 'pl', [
    'pages.explore',
    'galleryCard',
    'galleryFilter',
    'galleryQuickFilters',
    'galleryUI',
  ]);
  return { props: { messages, exploreEnabled }, revalidate: 300 };
}
