import { describe, expect, it } from 'vitest';
import { resolveMarketingVideo } from './marketingVideo.config';
import type {
  MarketingVideoAsset,
  MarketingVideoRegistry,
} from './marketingVideo.config';

const asset: MarketingVideoAsset = {
  id: 'kod-na-blacie',
  version: 'v1',
  src: '/media/kod-na-blacie/approved-en.mp4',
  cover: {
    small: '/media/kod-na-blacie/cover-en-360.webp',
    large: '/media/kod-na-blacie/cover-en-540.webp',
  },
  approved: true,
  captionsBurnedIn: false,
  durationSeconds: 58,
  captions: {
    en: '/media/kod-na-blacie/en.vtt',
    de: '/media/kod-na-blacie/de.vtt',
  },
};
const german: MarketingVideoAsset = {
  ...asset,
  version: 'v2',
  src: '/media/kod-na-blacie/approved-de.mp4',
  cover: {
    small: '/media/kod-na-blacie/cover-de-360.webp',
    large: '/media/kod-na-blacie/cover-de-540.webp',
  },
  captions: { de: '/media/kod-na-blacie/de.vtt' },
};
const registry: MarketingVideoRegistry = { pl: null, en: asset, de: null };

describe('approved marketing video resolution', () => {
  it('keeps the original hero until a locale film is approved', () => {
    expect(resolveMarketingVideo('pl', registry)).toBeNull();
    expect(resolveMarketingVideo('fr', registry)).toBeNull();
  });
  it('uses the matching locale asset and never falls back from DE to EN', () => {
    expect(resolveMarketingVideo('en', registry)).toEqual({
      asset,
      videoLanguage: 'en',
      captionLanguage: 'en',
      uiLanguage: 'en',
    });
    expect(resolveMarketingVideo('de', registry)).toBeNull();
    expect(resolveMarketingVideo('de', { ...registry, de: german })).toEqual({
      asset: german,
      videoLanguage: 'de',
      captionLanguage: 'de',
      uiLanguage: 'de',
    });
  });
  it('requires a caption track for the selected locale', () => {
    expect(
      resolveMarketingVideo('en', {
        pl: null,
        en: { ...asset, captions: { de: '/media/kod-na-blacie/de.vtt' } },
        de: null,
      })
    ).toBeNull();
  });
  it('rejects a missing cover or a cover outside the media directory', () => {
    expect(
      resolveMarketingVideo('en', {
        pl: null,
        en: {
          ...asset,
          cover: { ...asset.cover, small: '' as typeof asset.cover.small },
        },
        de: null,
      })
    ).toBeNull();
    expect(
      resolveMarketingVideo('en', {
        pl: null,
        en: {
          ...asset,
          cover: {
            small: '/img/cover.webp' as typeof asset.cover.small,
            large: asset.cover.large,
          },
        },
        de: null,
      })
    ).toBeNull();
  });
  it('rejects missing clean-caption metadata from an imported manifest', () => {
    const legacy = JSON.parse(JSON.stringify(asset)) as MarketingVideoAsset;
    Reflect.deleteProperty(legacy, 'captionsBurnedIn');
    expect(
      resolveMarketingVideo('en', { pl: null, en: legacy, de: null })
    ).toBeNull();
  });
  it('rejects invalid durations', () => {
    expect(
      resolveMarketingVideo('en', {
        pl: null,
        en: { ...asset, durationSeconds: 0 },
        de: null,
      })
    ).toBeNull();
    expect(
      resolveMarketingVideo('en', {
        pl: null,
        en: { ...asset, durationSeconds: Number.NaN },
        de: null,
      })
    ).toBeNull();
  });
});
