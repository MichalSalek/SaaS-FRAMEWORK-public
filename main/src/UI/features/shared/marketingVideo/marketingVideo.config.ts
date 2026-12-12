/** Only owner-approved distribution assets belong in this registry. */
export type VideoLanguage = 'pl' | 'en' | 'de';
export type CaptionLanguage = VideoLanguage;
export type MarketingVideoPath = `/media/kod-na-blacie/${string}.mp4`;
export type MarketingCoverPath = `/media/kod-na-blacie/${string}.webp`;
export type MarketingCaptionPath = `/media/kod-na-blacie/${string}.vtt`;

/** The cover is a static WebP pair: 360 px for phones, 540 px for 2x screens. */
export interface MarketingVideoCover {
  small: MarketingCoverPath;
  large: MarketingCoverPath;
}

export interface MarketingVideoAsset {
  id: 'kod-na-blacie';
  version: string;
  src: MarketingVideoPath;
  cover: MarketingVideoCover;
  durationSeconds: number;
  approved: true;
  /** Website uses native caption tracks; distribution files must not bake spoken subtitles in. */
  captionsBurnedIn: false;
  captions: Partial<Record<CaptionLanguage, MarketingCaptionPath>>;
}

export type MarketingVideoRegistry = Record<
  VideoLanguage,
  MarketingVideoAsset | null
>;

// DECISION: same-origin distribution. The film lives under a SHA-256 directory in `public/`,
// so the existing frontend deploy, immutable-cache rule and rollback carry it together with the
// page. A separate media subdomain is intentionally not used for this release: three 720p films
// add about 14 MB to a release, and the current homepage traffic does not justify a second host.
// Drafts and missing narration never become a public explainer. Until an approved locale asset
// is published, HomeHero keeps its existing product illustration and CTA.
export const MARKETING_VIDEOS: MarketingVideoRegistry = {
  pl: {
    id: 'kod-na-blacie',
    version: 'v15-73750765',
    src: '/media/kod-na-blacie/73750765b4b34ed3f4e8d39e4af85fd60c9edf44074fb1233add9fc1a32e4f4e/film-v15.mp4',
    cover: {
      small:
        '/media/kod-na-blacie/73750765b4b34ed3f4e8d39e4af85fd60c9edf44074fb1233add9fc1a32e4f4e/cover-360.webp',
      large:
        '/media/kod-na-blacie/73750765b4b34ed3f4e8d39e4af85fd60c9edf44074fb1233add9fc1a32e4f4e/cover-540.webp',
    },
    durationSeconds: 82,
    approved: true,
    captionsBurnedIn: false,
    captions: {
      pl: '/media/kod-na-blacie/73750765b4b34ed3f4e8d39e4af85fd60c9edf44074fb1233add9fc1a32e4f4e/film-v15.vtt',
    },
  },
  en: {
    id: 'kod-na-blacie',
    version: 'v15-9060b01e',
    src: '/media/kod-na-blacie/9060b01eaf42d8caf7cad02d45df5b6c43eb031d0e24456616cae3cdd6268c73/film-v15.mp4',
    cover: {
      small:
        '/media/kod-na-blacie/9060b01eaf42d8caf7cad02d45df5b6c43eb031d0e24456616cae3cdd6268c73/cover-360.webp',
      large:
        '/media/kod-na-blacie/9060b01eaf42d8caf7cad02d45df5b6c43eb031d0e24456616cae3cdd6268c73/cover-540.webp',
    },
    durationSeconds: 82,
    approved: true,
    captionsBurnedIn: false,
    captions: {
      en: '/media/kod-na-blacie/9060b01eaf42d8caf7cad02d45df5b6c43eb031d0e24456616cae3cdd6268c73/film-v15.vtt',
    },
  },
  de: {
    id: 'kod-na-blacie',
    version: 'v15-db64efff',
    src: '/media/kod-na-blacie/db64efff2c53ae2a99b01136bcdd4214ecb573d1ff0067c2d7beb78231cfa223/film-v15.mp4',
    cover: {
      small:
        '/media/kod-na-blacie/db64efff2c53ae2a99b01136bcdd4214ecb573d1ff0067c2d7beb78231cfa223/cover-360.webp',
      large:
        '/media/kod-na-blacie/db64efff2c53ae2a99b01136bcdd4214ecb573d1ff0067c2d7beb78231cfa223/cover-540.webp',
    },
    durationSeconds: 82,
    approved: true,
    captionsBurnedIn: false,
    captions: {
      de: '/media/kod-na-blacie/db64efff2c53ae2a99b01136bcdd4214ecb573d1ff0067c2d7beb78231cfa223/film-v15.vtt',
    },
  },
};

export interface ResolvedMarketingVideo {
  asset: MarketingVideoAsset;
  videoLanguage: VideoLanguage;
  captionLanguage: CaptionLanguage;
  uiLanguage: CaptionLanguage;
}

const isMarketingPath = (path: string): boolean =>
  path.startsWith('/media/kod-na-blacie/');

export function resolveMarketingVideo(
  locale: string,
  registry: MarketingVideoRegistry = MARKETING_VIDEOS
): ResolvedMarketingVideo | null {
  if (locale !== 'pl' && locale !== 'en' && locale !== 'de') {
    return null;
  }
  const language = locale as VideoLanguage;
  const asset = registry[language];
  if (
    !asset?.approved ||
    asset.captionsBurnedIn !== false ||
    !isMarketingPath(asset.src) ||
    !isMarketingPath(asset.cover.small) ||
    !isMarketingPath(asset.cover.large) ||
    !asset.captions[language] ||
    !isMarketingPath(asset.captions[language]) ||
    !Number.isFinite(asset.durationSeconds) ||
    asset.durationSeconds <= 0
  ) {
    return null;
  }
  return {
    asset,
    videoLanguage: language,
    captionLanguage: language,
    uiLanguage: language,
  };
}
