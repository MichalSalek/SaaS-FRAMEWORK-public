import { ButtonAtom } from '../../../components/Button/Button.atom';
import {
  comparisonFrameFile,
  devFilmUrl,
  illustratedFrameComparisons,
  silverPaletteComparison,
  type DevFilm,
  type DevFilmMusic,
} from '../../../../application/dev-films/dev-films.contract';
import styles from './DevFilmsPage.module.css';

export function DevFilmScenesMolecule({
  film,
  onSeek,
}: {
  film: DevFilm;
  onSeek: (time: number) => void;
}) {
  return (
    <>
      {film.chapters?.length ? (
        <details className={styles.timings}>
          <summary>Przejdź do sceny</summary>
          <div className={styles.actions} role='group' aria-label='Sceny filmu'>
            {film.chapters.map(chapter => (
              <ButtonAtom
                key={chapter.id}
                variant='outlined'
                onClick={() => onSeek(chapter.start)}>
                {chapter.id} {chapter.title}
              </ButtonAtom>
            ))}
          </div>
        </details>
      ) : null}
      {film.id === 'v13' && (
        <section aria-labelledby='comparison-v13'>
          <h3 id='comparison-v13'>Porównanie ilustracji V12 i V13</h3>
          <div className={styles.actions}>
            {illustratedFrameComparisons.map(({ second, label }) => (
              <a
                key={second}
                href={devFilmUrl(comparisonFrameFile(second))}
                className={styles.link}>
                00:{String(second).padStart(2, '0')} {label}
              </a>
            ))}
          </div>
        </section>
      )}
      {film.id === 'v14' && (
        <a href={devFilmUrl(silverPaletteComparison)} className={styles.link}>
          Porównaj kolorystykę V13 i V14
        </a>
      )}
    </>
  );
}

export function DevFilmCreditMolecule({ music }: { music: DevFilmMusic }) {
  return (
    <p className={styles.credit}>
      {music.label}: „{music.title}”, {music.author}.{' '}
      <a href={music.source} className={styles.link}>
        Źródło
      </a>
      ,{' '}
      <a href={music.licenseUrl} className={styles.link}>
        CC BY 4.0
      </a>
      . {music.edits}.
    </p>
  );
}

export function DevFilmErrorsMolecule({
  playbackError,
  failed,
}: {
  playbackError: boolean;
  failed: boolean;
}) {
  return (
    <>
      {playbackError && (
        <p role='alert'>
          Naciśnij odtwarzanie, aby kontynuować po zmianie filmu.
        </p>
      )}
      {failed && (
        <p role='alert'>
          Nie udało się odtworzyć filmu. Spróbuj pobrać plik poniżej.
        </p>
      )}
    </>
  );
}
