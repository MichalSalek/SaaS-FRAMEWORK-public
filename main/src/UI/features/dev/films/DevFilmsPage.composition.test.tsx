import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevFilmsPageComposition } from './DevFilmsPage.composition';
import { STORAGE_KEYS } from '../../../../application/client-device-storage/storage-keys.config';
import type { DevFilm } from '../../../../application/dev-films/dev-films.contract';

vi.mock('../../../components/AppLink/AppLink.atom', () => ({
  AppLinkAtom: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

const film = (id: string): DevFilm => ({
  id,
  title: `Film ${id}`,
  description: 'Opis',
  revision:
    id === 'instruction' ? 'V03' : id === 'current' ? 'V08' : id.toUpperCase(),
  seconds: id === 'instruction' ? 58 : 30,
  video: `film-${id}.mp4`,
  poster: `film-${id}.jpg`,
  captions: `film-${id}.vtt`,
  captionsDefault: false,
  note: 'Opis filmu.',
  downloads: [],
  voiceovers: [],
  music: null,
});
const notes = { recordingNote: 'Nagranie', timingNote: 'Czasy' };
const load = (manifest: unknown) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => manifest })
  );
  render(<DevFilmsPageComposition />);
};
const hash = (value: string) => {
  act(() => {
    window.history.pushState(null, '', value);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('local film chooser', () => {
  it('opens and switches V15 language pictures at the same playhead with shareable URLs', async () => {
    window.history.replaceState(null, '', '/dev/films/?lang=de&t=72#v15');
    const locales = (['pl', 'en', 'de'] as const).map(id => {
      const suffix = id === 'pl' ? '' : `-${id}`;
      return {
        id,
        video: `film-v15${suffix}.mp4`,
        poster: `film-v15${suffix}.jpg`,
        captions: `film-v15${suffix}.vtt`,
      };
    });
    load({
      version: 2,
      latestFilmId: 'v15',
      films: [{ ...film('v15'), seconds: 82, locales }],
      ...notes,
    });
    const player = (await screen.findByLabelText(
      'Film v15, 82 sekund'
    )) as HTMLVideoElement;
    await waitFor(() =>
      expect(player.getAttribute('src')).toBe('/api/dev/films/film-v15-de.mp4')
    );
    expect(player.getAttribute('poster')).toBe(
      '/api/dev/films/film-v15-de.jpg'
    );
    expect(player.querySelector('track')?.getAttribute('src')).toBe(
      '/api/dev/films/film-v15-de.vtt'
    );
    Object.defineProperty(player, 'duration', { value: 82 });
    player.scrollIntoView = vi.fn();
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(72);
    fireEvent.timeUpdate(player);
    expect(screen.getByRole('link', { name: 'EN' }).getAttribute('href')).toBe(
      '/dev/films/?lang=en&t=72#v15'
    );
    expect(screen.getByRole('link', { name: 'PL' }).getAttribute('href')).toBe(
      '/dev/films/?t=72#v15'
    );
    fireEvent.click(screen.getByRole('link', { name: 'EN' }));
    expect(window.location.search).toBe('?lang=en&t=72');
    expect(player.getAttribute('src')).toBe('/api/dev/films/film-v15-en.mp4');
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(72);
    expect(player.paused).toBe(true);
    expect(
      screen
        .getByRole('link', { name: 'Pobierz film (EN)' })
        .getAttribute('href')
    ).toBe('/api/dev/films/film-v15-en.mp4');
    fireEvent.click(screen.getByRole('link', { name: 'PL' }));
    fireEvent.loadedMetadata(player);
    expect(player.getAttribute('src')).toBe('/api/dev/films/film-v15.mp4');
    expect(player.currentTime).toBe(72);
    act(() => {
      window.history.replaceState(null, '', '/dev/films/?lang=de&t=44#v15');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() =>
      expect(player.getAttribute('src')).toBe('/api/dev/films/film-v15-de.mp4')
    );
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(44);
  });
  it('opens a linked film at the requested time without starting playback', async () => {
    window.history.replaceState(null, '', '/dev/films/?t=2#v13');
    load({
      version: 2,
      latestFilmId: 'v13',
      films: [{ ...film('v13'), seconds: 76 }, film('v12')],
      ...notes,
    });
    const player = (await screen.findByLabelText(
      'Film v13, 76 sekund'
    )) as HTMLVideoElement;
    Object.defineProperty(player, 'duration', { value: 76 });
    const reveal = vi.fn();
    player.scrollIntoView = reveal;
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(2);
    expect(player.paused).toBe(true);
    expect(reveal).toHaveBeenCalledWith({
      block: 'center',
      behavior: 'instant',
    });
    player.currentTime = 8;
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(8);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('ignores an invalid seek or a fragment that does not name the film', async () => {
    window.history.replaceState(null, '', '/dev/films/?t=-2#v13');
    load({ version: 2, latestFilmId: 'v13', films: [film('v13')], ...notes });
    const player = (await screen.findByLabelText(
      'Film v13, 30 sekund'
    )) as HTMLVideoElement;
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(0);
    cleanup();
    window.history.replaceState(null, '', '/dev/films/?t=2#unknown');
    load({ version: 2, latestFilmId: 'v13', films: [film('v13')], ...notes });
    const fallbackPlayer = (await screen.findByLabelText(
      'Film v13, 30 sekund'
    )) as HTMLVideoElement;
    fireEvent.loadedMetadata(fallbackPlayer);
    expect(fallbackPlayer.currentTime).toBe(0);
  });

  it('seeks to a numbered scene in the selected cut without playing a paused film', async () => {
    const preview = {
      ...film('v12'),
      seconds: 76,
      chapters: [{ id: '#7b', title: 'Ważne przed wizytą', start: 64.1 }],
    };
    load({
      version: 2,
      latestFilmId: 'v12',
      films: [preview, film('v08')],
      ...notes,
    });
    const player = (await screen.findByLabelText(
      'Film v12, 76 sekund'
    )) as HTMLVideoElement;
    fireEvent.click(screen.getByText('Przejdź do sceny'));
    fireEvent.click(
      screen.getByRole('button', { name: '#7b Ważne przed wizytą' })
    );
    expect(player.currentTime).toBe(64.1);
    expect(player.paused).toBe(true);
    hash('#v08');
    expect(
      await screen.findByRole('heading', { name: 'Film v08' })
    ).toBeTruthy();
    expect(screen.queryByText('Przejdź do sceny')).toBeNull();
  });
  it('uses the catalog latest and follows fragments on initial load and history changes', async () => {
    window.history.replaceState(null, '', '/dev/films/#v08');
    load({
      version: 2,
      latestFilmId: 'v11',
      films: [film('v08'), film('v09'), film('v11'), film('instruction')],
      ...notes,
    });
    expect(
      await screen.findByRole('heading', { name: 'Film v08' })
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'V11 (30 s)' }).getAttribute('href')
    ).toBe('#v11');
    hash('#v11');
    expect(screen.getByRole('heading', { name: 'Film v11' })).toBeTruthy();
    hash('#v03');
    expect(
      screen.getByRole('heading', { name: 'Film instruction' })
    ).toBeTruthy();
    hash('#v08');
    expect(screen.getByRole('heading', { name: 'Film v08' })).toBeTruthy();
    hash('#unknown');
    expect(screen.getByRole('heading', { name: 'Film v11' })).toBeTruthy();
  });

  it('loads original version 1 with its shared voiceover data', async () => {
    const { voiceovers: _voiceovers, ...originalCurrent } = film('current');
    const { voiceovers: _instructionVoiceovers, ...originalInstruction } =
      film('instruction');
    const voiceovers = [
      {
        id: 'pl',
        label: 'PL',
        title: 'Polski lektor',
        kind: 'voice',
        script: 'Tekst archiwalny',
        download: 'voiceover-pl.txt',
        cues: [],
      },
    ];
    load({
      version: 1,
      films: [originalCurrent, originalInstruction],
      voiceovers,
      ...notes,
    });
    expect(await screen.findByText('Tekst archiwalny')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'V08 (30 s)' }).getAttribute('href')
    ).toBe('#v08');
    expect(
      screen.queryByRole('link', { name: /Porównaj pierwsze ujęcie/ })
    ).toBeNull();
    hash('#v03');
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Film instruction' })
      ).toBeTruthy()
    );
  });
  it('auditions tracks at the same position, keeps sound settings and explicitly saves a favorite', async () => {
    const original = {
      id: 'clean',
      video: 'film-v11.mp4',
      label: 'Muzyka',
      title: 'Clean Soul',
      author: 'Autor A',
      source: 'https://example.com/a',
      licenseUrl: 'https://example.com/license',
      edits: 'Fragment 45 sekund',
      mood: 'spokojny fortepian',
    };
    const alternative = {
      ...original,
      id: 'retro',
      video: 'film-v11-retro.mp4',
      title: 'Funkorama',
      author: 'Autor B',
      mood: 'dotychczasowa muzyka',
      source: 'https://example.com/b',
    };
    const v11 = {
      ...film('v11'),
      video: original.video,
      music: original,
      musicOptions: [original, alternative],
      downloads: [{ label: 'Pobierz film', asset: original.video }],
    };
    const manifest = {
      version: 2,
      latestFilmId: 'v11',
      films: [v11, film('v08')],
      ...notes,
    };
    load(manifest);
    const player = (await screen.findByLabelText(
      'Film v11, 30 sekund'
    )) as HTMLVideoElement;
    const play = vi.spyOn(player, 'play').mockResolvedValue();
    const paused = vi.spyOn(player, 'paused', 'get').mockReturnValue(false);
    player.currentTime = 12;
    player.volume = 0.4;
    player.muted = true;
    player.playbackRate = 1.5;
    const captionTrack = { mode: 'showing' };
    Object.defineProperty(player, 'textTracks', { value: [captionTrack] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Funkorama (dotychczasowa muzyka)' })
    );
    expect(player.getAttribute('src')).toBe(
      '/api/dev/films/film-v11-retro.mp4'
    );
    captionTrack.mode = 'disabled';
    fireEvent.loadedMetadata(player);
    expect(captionTrack.mode).toBe('showing');
    expect(player.currentTime).toBe(12);
    expect(player.volume).toBe(0.4);
    expect(player.muted).toBe(true);
    expect(player.playbackRate).toBe(1.5);
    expect(play).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByRole('link', { name: 'Pobierz film z wybraną muzyką' })
        .getAttribute('href')
    ).toBe('/api/dev/films/film-v11-retro.mp4');
    expect(
      screen.getByRole('link', { name: 'Źródło' }).getAttribute('href')
    ).toBe('https://example.com/b');
    expect(
      window.localStorage.getItem(
        `${STORAGE_KEYS.DEV_FILMS_FAVORITE_PREFIX}v11`
      )
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zapisz mój wybór' }));
    expect(
      window.localStorage.getItem(
        `${STORAGE_KEYS.DEV_FILMS_FAVORITE_PREFIX}v11`
      )
    ).toBe('retro');
    expect(
      screen.getByText('Twój zapisany podkład to „Funkorama”.')
    ).toBeTruthy();
    paused.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole('button', { name: 'Clean Soul (spokojny fortepian)' })
    );
    fireEvent.loadedMetadata(player);
    expect(play).toHaveBeenCalledTimes(1);
    cleanup();
    load(manifest);
    const restored = await screen.findByLabelText('Film v11, 30 sekund');
    expect(
      await screen.findByText('Twój zapisany podkład to „Funkorama”.')
    ).toBeTruthy();
    expect(restored.getAttribute('src')).toBe(
      '/api/dev/films/film-v11-retro.mp4'
    );
  });
  it('explains when playback or saving a favorite is blocked', async () => {
    const option = {
      id: 'first',
      video: 'film-v11.mp4',
      label: 'Muzyka',
      title: 'Pierwsza',
      author: 'Autor',
      source: 'https://example.com/a',
      licenseUrl: 'https://example.com/license',
      edits: 'Fragment 45 sekund',
      mood: 'pianino',
    };
    const alternative = {
      ...option,
      id: 'second',
      video: 'film-v11-second.mp4',
      title: 'Druga',
    };
    load({
      version: 2,
      latestFilmId: 'v11',
      films: [
        {
          ...film('v11'),
          video: option.video,
          music: option,
          musicOptions: [option, alternative],
        },
      ],
      ...notes,
    });
    const player = (await screen.findByLabelText(
      'Film v11, 30 sekund'
    )) as HTMLVideoElement;
    vi.spyOn(player, 'paused', 'get').mockReturnValue(false);
    vi.spyOn(player, 'play').mockRejectedValue(new Error('play blocked'));
    fireEvent.click(screen.getByRole('button', { name: 'Druga (pianino)' }));
    fireEvent.loadedMetadata(player);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Naciśnij odtwarzanie'
    );
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Zapisz mój wybór' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Nie udało się zapisać wyboru'
    );
  });
});
