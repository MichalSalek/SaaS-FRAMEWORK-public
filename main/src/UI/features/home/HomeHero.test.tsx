import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeHeroOrganism } from './HomeHero.organism';
import type { MarketingVideoRegistry } from '../shared/marketingVideo/marketingVideo.config';

vi.mock('next-intl', () => ({
  useLocale: () => 'pl',
  useTranslations: () => (key: string) => key,
}));
vi.mock('../shared/lpScenes/HeroAppScenes.molecule', () => ({
  HeroPhoneStageMolecule: () => <div role='img' aria-label='existing phone' />,
}));
vi.mock('../../components/AppParagraphLink/AppParagraphLink.atom', () => ({
  AppParagraphLinkAtom: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));
vi.mock('../shared/marketingVideo/MarketingVideo.organism', () => ({
  MarketingVideoOrganism: () => <button>play video</button>,
}));
const emptyRegistry: MarketingVideoRegistry = { pl: null, en: null, de: null };
const registry: MarketingVideoRegistry = {
  pl: {
    id: 'kod-na-blacie',
    version: 'v1',
    src: '/media/kod-na-blacie/pl.mp4',
    cover: {
      small: '/media/kod-na-blacie/cover-pl-360.webp',
      large: '/media/kod-na-blacie/cover-pl-540.webp',
    },
    durationSeconds: 58,
    approved: true,
    captionsBurnedIn: false,
    captions: { pl: '/media/kod-na-blacie/pl.vtt' },
  },
  en: null,
  de: null,
};
afterEach(cleanup);

describe('home explainer integration', () => {
  it('preserves the current illustration and signup when no approved film exists', () => {
    const signup = vi.fn();
    render(
      <HomeHeroOrganism onSignup={signup} videoRegistry={emptyRegistry} />
    );
    expect(screen.getByRole('img', { name: 'existing phone' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'play video' })).toBeNull();
    expect(
      screen.queryByRole('link', { name: 'hero.ctaForClients' })
    ).toBeNull();
    expect(screen.queryByText('hero.proof1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'hero.ctaPrimary' }));
    expect(signup).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
  it('keeps the phone under playback and the signup ahead of both', () => {
    const signup = vi.fn();
    render(<HomeHeroOrganism onSignup={signup} videoRegistry={registry} />);
    const primary = screen.getByRole('button', { name: 'hero.ctaPrimary' });
    const play = screen.getByRole('button', { name: 'play video' });
    const phone = screen.getByRole('img', { name: 'existing phone' });
    expect(
      primary.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      play.compareDocumentPosition(phone) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      screen.queryByRole('link', { name: 'hero.ctaForClients' })
    ).toBeNull();
    expect(screen.queryByText('hero.proof1')).toBeNull();
    fireEvent.click(primary);
    expect(signup).toHaveBeenCalledOnce();
  });
});
