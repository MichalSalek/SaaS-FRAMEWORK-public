import { useEffect, useRef, useState } from 'react';
import { ButtonAtom } from '../../../components/Button/Button.atom';
import {
  getFromClientStorage,
  setToClientStorage,
} from '../../../../application/client-device-storage/clientStorage.possibilities.api';
import { STORAGE_KEYS } from '../../../../application/client-device-storage/storage-keys.config';
import {
  devFilmLocaleUrl,
  linkedFilmTime,
  devFilmUrl,
  type DevFilm,
} from '../../../../application/dev-films/dev-films.contract';
import styles from './DevFilmsPage.module.css';
import { DevFilmLocalesMolecule } from './DevFilmLocales.molecule';
import {
  DevFilmScenesMolecule,
  DevFilmCreditMolecule,
  DevFilmErrorsMolecule,
} from './DevFilmScenes.molecule';

type PlaybackState = {
  time: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  captions?: TextTrackMode;
  resume: boolean;
};

export function DevFilmPlayerOrganism({ film }: { film: DevFilm }) {
  const [failed, setFailed] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [selectedVideo, setSelectedVideo] = useState(film.video);
  const [favorite, setFavorite] = useState<string | null>(null);
  const [favoriteMessage, setFavoriteMessage] = useState('');
  const [linkTime, setLinkTime] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  const selectedVideoRef = useRef(film.video);
  const pendingPlayback = useRef<PlaybackState | null>(null);
  const initialSeekApplied = useRef(false);
  const switchNumber = useRef(0);
  const options = film.musicOptions ?? [];
  const selectedOption = options.find(option => option.video === selectedVideo);
  const favoriteOption = options.find(option => option.id === favorite);
  const music = selectedOption ?? film.music;
  const selectedLocale = film.locales?.find(
    locale => locale.video === selectedVideo
  );
  const favoriteKey = `${STORAGE_KEYS.DEV_FILMS_FAVORITE_PREFIX}${film.id}`;
  useEffect(() => {
    try {
      const id = getFromClientStorage({ key: favoriteKey });
      const saved = film.musicOptions?.find(option => option.id === id);
      setFavorite(saved?.id ?? null);
      selectedVideoRef.current = saved?.video ?? film.video;
      setSelectedVideo(saved?.video ?? film.video);
    } catch {
      setFavorite(null);
    }
  }, [favoriteKey, film]);

  const selectVideo = (video: string) => {
    if (video === selectedVideoRef.current) {
      return;
    }
    const element = player.current;
    if (element) {
      pendingPlayback.current = pendingPlayback.current ?? {
        time: element.currentTime,
        volume: element.volume,
        muted: element.muted,
        playbackRate: element.playbackRate,
        captions: element.textTracks?.[0]?.mode,
        resume: !element.paused,
      };
    }
    switchNumber.current += 1;
    setFailed(false);
    setPlaybackError(false);
    setFavoriteMessage('');
    selectedVideoRef.current = video;
    setSelectedVideo(video);
  };

  // A shared URL is also the source of truth when navigating back and forward.
  useEffect(() => {
    if (!film.locales?.length) {
      return;
    }
    const syncLocation = () => {
      const url = new URL(window.location.href);
      const locale =
        film.locales?.find(item => item.id === url.searchParams.get('lang')) ??
        film.locales?.[0];
      if (!locale) {
        return;
      }
      const time = linkedFilmTime(url, film);
      if (time !== null) {
        const element = player.current;
        if (selectedVideoRef.current === locale.video && element?.readyState) {
          element.currentTime = time;
        } else {
          initialSeekApplied.current = false;
        }
        setLinkTime(Math.floor(time));
      }
      selectVideo(locale.video);
    };
    syncLocation();
    window.addEventListener('popstate', syncLocation);
    return () => window.removeEventListener('popstate', syncLocation);
  }, [film]);

  const saveFavorite = () => {
    if (!selectedOption) {
      return;
    }
    try {
      setToClientStorage({ key: favoriteKey, value: selectedOption.id });
      setFavorite(selectedOption.id);
      setFavoriteMessage('Wybór zapisany w tej przeglądarce.');
    } catch {
      setFavoriteMessage('Nie udało się zapisać wyboru w tej przeglądarce.');
    }
  };

  return (
    <article className={styles.card} aria-labelledby={`film-${film.id}`}>
      <header className={styles.filmHeader}>
        <div className={styles.meta}>
          <span>{film.revision}</span>
          <span>{film.seconds} sekund</span>
        </div>
        <h2 id={`film-${film.id}`}>{film.title}</h2>
        <p>{film.description}</p>
      </header>
      {film.locales && (
        <DevFilmLocalesMolecule
          film={film}
          selectedId={selectedLocale?.id}
          time={linkTime}
          onSelect={locale => {
            const time = player.current?.currentTime ?? linkTime;
            window.history.pushState(
              null,
              '',
              devFilmLocaleUrl(film, locale.id, time)
            );
            selectVideo(locale.video);
          }}
        />
      )}
      <div className={options.length ? styles.audition : undefined}>
        <video
          ref={player}
          className={styles.video}
          width={1080}
          height={1920}
          controls
          playsInline
          preload='metadata'
          poster={devFilmUrl(selectedLocale?.poster ?? film.poster)}
          src={devFilmUrl(selectedVideo)}
          onTimeUpdate={
            film.locales
              ? event =>
                  setLinkTime(Math.floor(event.currentTarget.currentTime))
              : undefined
          }
          onLoadedMetadata={event => {
            const element = event.currentTarget;
            const state = pendingPlayback.current;
            let initialTime: number | null = null;
            if (!initialSeekApplied.current) {
              initialSeekApplied.current = true;
              initialTime = linkedFilmTime(new URL(window.location.href), film);
              if (initialTime !== null) {
                element.scrollIntoView({
                  block: 'center',
                  behavior: 'instant',
                });
              }
            }
            const time = initialTime ?? state?.time;
            if (time !== undefined) {
              element.currentTime = Number.isFinite(element.duration)
                ? Math.min(time, element.duration)
                : time;
            }
            if (!state) {
              return;
            }
            pendingPlayback.current = null;
            element.volume = state.volume;
            element.muted = state.muted;
            element.playbackRate = state.playbackRate;
            if (state.captions !== undefined && element.textTracks.length > 0) {
              element.textTracks[0].mode = state.captions;
            }
            if (state.resume) {
              const currentSwitch = switchNumber.current;
              void element.play().catch(() => {
                if (switchNumber.current === currentSwitch) {
                  setPlaybackError(true);
                }
              });
            }
          }}
          aria-label={`${film.title}, ${film.seconds} sekund`}
          onPlay={event => {
            // A second preview must not speak or play music over the first one.
            const active = event.currentTarget;
            active
              .closest('main')
              ?.querySelectorAll('video')
              .forEach(video => {
                if (video !== active) {
                  video.pause();
                }
              });
          }}
          onError={() => setFailed(true)}>
          <track
            kind='captions'
            srcLang={selectedLocale?.id ?? 'pl'}
            label={selectedLocale?.id.toUpperCase() ?? 'Polski'}
            src={devFilmUrl(selectedLocale?.captions ?? film.captions)}
            default={film.captionsDefault}
          />
        </video>
        {options.length > 0 && (
          <section
            className={styles.musicChooser}
            aria-labelledby={`music-${film.id}`}>
            <h3 id={`music-${film.id}`}>Porównaj muzykę</h3>
            <p>Włącz film i przełączaj utwory w tym samym fragmencie.</p>
            <div
              className={styles.musicOptions}
              role='group'
              aria-label='Podkład muzyczny'>
              {options.map(option => (
                <ButtonAtom
                  key={option.id}
                  variant='outlined'
                  className={
                    selectedVideo === option.video ? styles.selected : ''
                  }
                  aria-pressed={selectedVideo === option.video}
                  onClick={() => selectVideo(option.video)}>
                  {option.title} ({option.mood})
                </ButtonAtom>
              ))}
            </div>
            {favoriteOption && (
              <p>Twój zapisany podkład to „{favoriteOption.title}”.</p>
            )}
            <ButtonAtom variant='outlined' onClick={saveFavorite}>
              Zapisz mój wybór
            </ButtonAtom>
            {favoriteMessage && <p role='status'>{favoriteMessage}</p>}
          </section>
        )}
      </div>
      <DevFilmScenesMolecule
        film={film}
        onSeek={time => {
          if (pendingPlayback.current) {
            pendingPlayback.current.time = time;
          }
          if (player.current) {
            player.current.currentTime = time;
          }
        }}
      />
      <DevFilmErrorsMolecule playbackError={playbackError} failed={failed} />
      <p>{film.note}</p>
      <div className={styles.actions}>
        {selectedLocale && (
          <a href={devFilmUrl(selectedVideo)} download className={styles.link}>
            Pobierz film ({selectedLocale.id.toUpperCase()})
          </a>
        )}
        {options.length > 0 && (
          <a href={devFilmUrl(selectedVideo)} download className={styles.link}>
            Pobierz film z wybraną muzyką
          </a>
        )}
        {film.downloads
          .filter(
            download => options.length === 0 || download.asset !== film.video
          )
          .map(download => (
            <a
              key={download.asset}
              href={devFilmUrl(download.asset)}
              download
              className={styles.link}>
              {download.label}
            </a>
          ))}
      </div>
      {music && <DevFilmCreditMolecule music={music} />}
    </article>
  );
}
