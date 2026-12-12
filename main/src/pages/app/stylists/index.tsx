import { useEffect } from 'react';
import { useRouter } from 'next/router';
import type { GetStaticPropsContext } from 'next';
import { getI18nMessages } from '../../../application/i18n/i18n.loader';
import { buildExploreTabHref } from '../../../UI/features/explore/exploreTab.query';

export default function StylistsPage() {
  const router = useRouter();
  // /app/stylists is a pure redirect into the discovery feed, opened on its
  // "Stylistki" tab (the route is "browse stylists"; landing on the default
  // "Stylizacje" tab made the drawer label lie). It redirects unconditionally:
  // while EXPLORE_ENABLED is off (kernel default, parked) /app/explore renders
  // the "coming soon" teaser, and once an admin enables the flag the same
  // redirect lands on the feed's "Stylistki" tab, so no flag check is needed here.
  useEffect(() => {
    void router.replace(buildExploreTabHref('stylists'));
  }, [router]);

  return null;
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  const messages = await getI18nMessages(locale || 'pl', [
    'stylist',
    // The explore empty state and the nail-length chips of the filter.
    'pages.explore',
    'galleryFilter',
  ]);
  return { props: { messages } };
}
