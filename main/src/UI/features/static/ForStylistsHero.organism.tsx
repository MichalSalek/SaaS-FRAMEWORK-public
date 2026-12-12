// UI/features/static/ForStylistsHero.organism.tsx
// The hero of the page for stylists.
//
// DECISION: the hero media is the tap-filterable gallery (photos sell better).
// The drawn client conversation from the other candidate lives lower, in
// the inspiration-session section and on the home page. (owner)

import { useTranslations } from 'next-intl';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { AppParagraphLinkAtom } from '../../components/AppParagraphLink/AppParagraphLink.atom';
import { LinkButtonAtom } from '../../components/Button/LinkButton.atom';
import { LpHeroOrganism } from '../../components/LpHero/LpHero.organism';
import { GalleryFilterDemoOrganism } from '../shared/lpScenes/GalleryFilterDemo.organism';
import styles from './ForStylistsPage.module.css';

interface ForStylistsHeroProps {
  /** Real href, so the start path is a link crawlers and assistants can follow. */
  signupHref: string;
  onSignup: () => void;
}

export function ForStylistsHeroOrganism({
  signupHref,
  onSignup,
}: ForStylistsHeroProps) {
  const t = useTranslations('static.forStylists');
  return (
    <LpHeroOrganism
      headingId='stylists-hero-heading'
      headline={t('hero.headlineLine1')}
      headlineAccent={t('hero.headlineAccent')}
      lead={t('hero.lead')}
      lede={t('hero.lede')}
      shimmerCta
      className={styles.heroWideMedia}
      actions={
        <LinkButtonAtom
          href={signupHref}
          direction='forward'
          variant='primary'
          size='lg'
          onClick={e => {
            e.preventDefault();
            onSignup();
          }}>
          {t('hero.cta')}
        </LinkButtonAtom>
      }
      meta={t('hero.proof1')}
      aside={
        <AppParagraphLinkAtom href={ROUTES_FRONT.FOR_CLIENTS}>
          {t('hero.ctaForClients')}
        </AppParagraphLinkAtom>
      }
      media={<GalleryFilterDemoOrganism size='hero' />}
    />
  );
}
