import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { trackFlowStep } from '../../../application/analytics/flow-events';
import { AppLayoutComposition } from '../../layouts/AppLayout.composition';
import { useAppRole } from '../../layouts/useAppRole';
import { EmptyStateAtom } from '../../components/EmptyState/EmptyState.atom';
import { IllustrationAtom } from '../../components/Illustration/Illustration.atom';
import { LP_ASSETS } from '../../assets/lpAssets';

/**
 * What `/app/explore` shows while EXPLORE_ENABLED is off.
 *
 * DECISION: the parked discovery feed is announced, not hidden. The route, the drawer entries and
 * the client dashboard card all stay reachable and lead here instead of to a 404 or nowhere, so a
 * person who follows them learns what is coming. The feed hooks never mount (the page chooses this
 * composition before `ExplorePageComposition`), so the backend's 404 for the parked feed is never
 * called. The body speaks to the viewer's role: a client is told what she will find, a stylist that
 * clients will find her. While the role is unknown the text is left out rather than guessed.
 */
export function ExploreTeaserComposition() {
  const t = useTranslations('pages.explore');
  return (
    <AppLayoutComposition title={t('title')}>
      <ExploreTeaserInner />
    </AppLayoutComposition>
  );
}

function ExploreTeaserInner() {
  const t = useTranslations('pages.explore');
  const { role, isRoleResolved } = useAppRole();
  const body = role === 'stylist' ? 'teaserBodyStylist' : 'teaserBodyClient';
  // Once per visit, and only when the role is known: the step is counted per audience (the text she saw).
  const trackedRef = useRef(false);
  useEffect(() => {
    if (!isRoleResolved || trackedRef.current) {
      return;
    }
    trackedRef.current = true;
    trackFlowStep('explore', 'teaser_opened', {
      audience: role === 'stylist' ? 'stylist' : 'client',
      measurement_version: 1,
    });
  }, [isRoleResolved, role]);

  return (
    <EmptyStateAtom
      size='page'
      illustration={
        <IllustrationAtom src={LP_ASSETS.empty.emptyExplore} size='lg' />
      }
      title={t('teaserTitle')}
      titleAs='h1'
      {...(isRoleResolved ? { description: t(body) } : {})}
    />
  );
}
