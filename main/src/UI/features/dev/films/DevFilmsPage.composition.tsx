import { Fragment, useEffect, useRef, useState } from 'react';
import { AppLinkAtom } from '../../../components/AppLink/AppLink.atom';
import { ButtonAtom } from '../../../components/Button/Button.atom';
import { LinkButtonAtom } from '../../../components/Button/LinkButton.atom';
import {
  devFilmUrl,
  devFilmFragment,
  normalizeDevFilmsManifest,
  type DevFilm,
  type DevFilmsManifest,
} from '../../../../application/dev-films/dev-films.contract';
import styles from './DevFilmsPage.module.css';
import { DevFilmPlayerOrganism } from './DevFilmPlayer.organism';

function Voiceover({ data, film }: { data: DevFilmsManifest; film: DevFilm }) {
  const [language, setLanguage] = useState('pl');
  const [copied, setCopied] = useState('');
  const script = useRef<HTMLParagraphElement>(null);
  const selected = film.voiceovers.find(version => version.id === language);
  if (!selected) {
    return null;
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(selected.script);
      setCopied(
        selected.kind === 'voice' ? 'Tekst skopiowany.' : 'Napisy skopiowane.'
      );
    } catch {
      if (script.current) {
        window.getSelection()?.selectAllChildren(script.current);
      }
      setCopied('Tekst jest zaznaczony. Skopiuj go ręcznie.');
    }
  };
  return (
    <section className={styles.card} aria-labelledby='voiceovers-heading'>
      <h2 id='voiceovers-heading'>Teksty do lektora</h2>
      <p>
        PL: polski lektor. EN: angielski lektor. DE: angielski lektor i
        niemieckie napisy.
      </p>
      <p>{data.recordingNote}</p>
      <div
        className={styles.actions}
        role='group'
        aria-label='Język nagrania lub napisów'>
        {film.voiceovers.map(version => (
          <ButtonAtom
            key={version.id}
            variant='outlined'
            aria-pressed={selected.id === version.id}
            className={selected.id === version.id ? styles.selected : ''}
            onClick={() => {
              setLanguage(version.id);
              setCopied('');
            }}>
            {version.label}
          </ButtonAtom>
        ))}
      </div>
      <h3>{selected.title}</h3>
      {selected.direction && <p>{selected.direction}</p>}
      <p ref={script} className={styles.script}>
        {selected.script}
      </p>
      <div className={styles.actions}>
        <ButtonAtom variant='outlined' onClick={() => void copy()}>
          {selected.kind === 'voice' ? 'Kopiuj tekst' : 'Kopiuj napisy'}
        </ButtonAtom>
        <a
          href={devFilmUrl(selected.download)}
          download
          className={styles.link}>
          Pobierz {selected.kind === 'voice' ? 'TXT' : 'SRT'}
        </a>
        {selected.sampleUrl && (
          <a
            href={selected.sampleUrl}
            className={styles.link}
            target='_blank'
            rel='noopener noreferrer'>
            Posłuchaj próbki głosu
          </a>
        )}
      </div>
      <p role='status' className={styles.copyStatus}>
        {copied}
      </p>
      <details className={styles.timings}>
        <summary>Czasy do montażu</summary>
        <p>{data.timingNote}</p>
        <table>
          <thead>
            <tr>
              <th scope='col'>Sekundy</th>
              <th scope='col'>Tekst</th>
            </tr>
          </thead>
          <tbody>
            {selected.cues.map(cue => (
              <tr key={cue.start}>
                <td>
                  {Math.floor(cue.start)} do {Math.ceil(cue.end)} s
                </td>
                <td>{cue.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

export function DevFilmsPageComposition() {
  const [data, setData] = useState<DevFilmsManifest | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [fragment, setFragment] = useState('');
  useEffect(() => {
    const update = () => setFragment(window.location.hash.slice(1));
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    setError(false);
    void fetch(devFilmUrl('manifest.json'), {
      signal: abort.signal,
      cache: 'no-store',
    })
      .then(async response => {
        if (!response.ok) {
          throw new Error('Local films unavailable');
        }
        const result = normalizeDevFilmsManifest(await response.json());
        setData(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setError(true);
        }
      });
    return () => abort.abort();
  }, [attempt]);
  const selected =
    data?.films.find(film => devFilmFragment(film) === fragment) ??
    data?.films.find(film => film.id === data.latestFilmId);
  const hasComparison =
    data?.films.some(film => film.id === 'v08') &&
    data.films.some(film => film.id === 'v09');
  return (
    <main className={styles.page}>
      <div className={styles.wrap}>
        <AppLinkAtom href='/dev' className={styles.link}>
          Narzędzia deweloperskie
        </AppLinkAtom>
        <header className={styles.heading}>
          <h1>Filmy Nailfolio</h1>
          <p>
            Porównaj wersje filmu o wyborze wzoru i odtwórz osobny instruktaż.
            Teksty do nagrania odpowiadają wybranej wersji filmu.
          </p>
        </header>
        {!data && !error && <p role='status'>Wczytywanie filmów…</p>}
        {error && (
          <section className={styles.card}>
            <h2>Materiały lokalne są niedostępne</h2>
            <p>
              Przywróć je poleceniem <code>npm run review:local</code> w
              katalogu filmu, a potem odśwież ten widok.
            </p>
            <ButtonAtom
              variant='outlined'
              onClick={() => setAttempt(value => value + 1)}>
              Spróbuj ponownie
            </ButtonAtom>
          </section>
        )}
        {data && (
          <>
            <section
              className={styles.chooser}
              aria-labelledby='versions-heading'>
              <h2 id='versions-heading'>Wybierz film</h2>
              <div
                className={styles.actions}
                role='group'
                aria-label='Wersja filmu'>
                {data.films.map(film => (
                  <LinkButtonAtom
                    key={film.id}
                    href={`#${devFilmFragment(film)}`}
                    variant='outlined'
                    aria-current={selected?.id === film.id ? 'true' : undefined}
                    className={selected?.id === film.id ? styles.selected : ''}>
                    {film.id === 'instruction'
                      ? 'Instruktaż V03'
                      : film.variantLabel
                        ? `${film.revision} (${film.variantLabel})`
                        : `${film.revision} (${film.seconds} s)`}
                  </LinkButtonAtom>
                ))}
              </div>
              {hasComparison && (
                <a
                  href={devFilmUrl('opening-v08-v09.jpg')}
                  className={styles.link}>
                  Porównaj pierwsze ujęcie V08 i V09
                </a>
              )}
            </section>
            {selected && (
              <Fragment key={selected.id}>
                <DevFilmPlayerOrganism film={selected} />
                {selected.voiceovers.length > 0 && (
                  <Voiceover data={data} film={selected} />
                )}
              </Fragment>
            )}
          </>
        )}
      </div>
    </main>
  );
}
