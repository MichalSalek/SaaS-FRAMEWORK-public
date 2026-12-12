export const illustratedFrameComparisons = [
  { second: 2, label: 'Dłoń oparta na blacie' },
  { second: 4, label: 'Dłoń obok telefonu' },
  { second: 11, label: 'Czubek długiego paznokcia' },
  { second: 24, label: 'Telefon w domu' },
] as const;
export const comparisonFrameFile = (second: number) =>
  `compare-v12-v13-${String(second).padStart(2, '0')}.jpg`;
export const silverPaletteComparison = 'palette-v13-v14.jpg';

export const DEV_FILM_ALIASES = [
  'manifest.json',
  'film-current.mp4',
  'film-current.vtt',
  'film-current.jpg',
  'film-instruction.mp4',
  'film-instruction.vtt',
  'film-instruction.jpg',
  'film-instruction-original.mp4',
  'voiceover-pl.txt',
  'voiceover-en.txt',
  'captions-de.srt',
  'opening-v08-v09.jpg',
  silverPaletteComparison,
  ...illustratedFrameComparisons.map(({ second }) =>
    comparisonFrameFile(second)
  ),
] as const;

// Only versioned media and their versioned recording materials may be added.
const versionedAsset =
  /^(?:film-v[0-9]{2,}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\.mp4|film-v[0-9]{2,}(?:-(?:en|de))?\.(?:vtt|jpg)|voiceover-v[0-9]{2,}-(?:pl|en)\.txt|captions-v[0-9]{2,}-de\.srt)$/;
export function isDevFilmAsset(name: string): boolean {
  return (
    DEV_FILM_ALIASES.some(alias => alias === name) || versionedAsset.test(name)
  );
}

export type DevFilmAsset = string;
export type DevVoiceover = {
  id: 'pl' | 'en' | 'de';
  label: string;
  title: string;
  kind: 'voice' | 'captions';
  direction?: string;
  sampleUrl?: string;
  script: string;
  download: DevFilmAsset;
  cues: Array<{ start: number; end: number; text: string }>;
};
export type DevFilmMusic = {
  label: string;
  title: string;
  author: string;
  source: string;
  licenseUrl: string;
  edits: string;
};
export type DevFilmMusicOption = DevFilmMusic & {
  id: string;
  video: DevFilmAsset;
  mood: string;
};
export type DevFilm = {
  id: string;
  variantLabel?: string;
  title: string;
  description: string;
  revision: string;
  seconds: number;
  video: DevFilmAsset;
  poster: DevFilmAsset;
  captions: DevFilmAsset;
  captionsDefault: boolean;
  locales?: Array<{
    id: 'pl' | 'en' | 'de';
    video: DevFilmAsset;
    poster: DevFilmAsset;
    captions: DevFilmAsset;
  }>;
  note: string;
  downloads: Array<{ label: string; asset: DevFilmAsset }>;
  voiceovers: DevVoiceover[];
  music: DevFilmMusic | null;
  musicOptions?: DevFilmMusicOption[];
  chapters?: Array<{ id: string; title: string; start: number }>;
};
export type DevFilmsManifest = {
  version: 2;
  latestFilmId: string;
  films: DevFilm[];
  recordingNote: string;
  timingNote: string;
};
export const devFilmUrl = (asset: DevFilmAsset) => `/api/dev/films/${asset}`;

// The original v1 library stored recording material once at the top level.
// Also accept the short-lived v1 catalog that stored it per film.
export function normalizeDevFilmsManifest(value: unknown): DevFilmsManifest {
  if (value === null || typeof value !== 'object') {
    throw new Error('Invalid local film manifest');
  }
  const input = value as Record<string, unknown>;
  if (
    (input.version !== 1 && input.version !== 2) ||
    !Array.isArray(input.films) ||
    input.films.length === 0
  ) {
    throw new Error('Invalid local film manifest');
  }
  const films = input.films.map((item: unknown) => {
    if (item === null || typeof item !== 'object') {
      throw new Error('Invalid local film');
    }
    const film = item as DevFilm;
    if (typeof film.id !== 'string' || typeof film.revision !== 'string') {
      throw new Error('Invalid local film');
    }
    const voiceovers =
      film.voiceovers ??
      (input.version === 1 && film.id !== 'instruction'
        ? input.voiceovers
        : []);
    if (!Array.isArray(voiceovers)) {
      throw new Error('Invalid local film voiceovers');
    }
    return { ...film, voiceovers };
  });
  const latestFilmId =
    input.version === 2
      ? input.latestFilmId
      : films.filter(film => film.id !== 'instruction').at(-1)?.id;
  if (
    typeof latestFilmId !== 'string' ||
    !films.some(
      film => film.id === latestFilmId && film.id !== 'instruction'
    ) ||
    typeof input.recordingNote !== 'string' ||
    typeof input.timingNote !== 'string'
  ) {
    throw new Error('Invalid local film manifest');
  }
  return {
    version: 2,
    latestFilmId,
    films,
    recordingNote: input.recordingNote,
    timingNote: input.timingNote,
  };
}

export function devFilmFragment(film: DevFilm): string {
  return film.id === 'instruction'
    ? 'v03'
    : film.id === 'current'
      ? film.revision.toLowerCase()
      : film.id;
}

export function linkedFilmTime(url: URL, film: DevFilm): number | null {
  const value = url.searchParams.get('t');
  if (
    url.hash.slice(1) !== devFilmFragment(film) ||
    !value ||
    !/^\d+(?:\.\d+)?$/.test(value)
  ) {
    return null;
  }
  const time = Number(value);
  return Number.isFinite(time) ? Math.min(time, film.seconds) : null;
}

export function devFilmLocaleUrl(
  film: DevFilm,
  locale: 'pl' | 'en' | 'de',
  time: number
) {
  const query = new URLSearchParams();
  if (locale !== 'pl') {
    query.set('lang', locale);
  }
  query.set('t', String(Math.floor(time)));
  return `/dev/films/?${query.toString()}#${devFilmFragment(film)}`;
}
