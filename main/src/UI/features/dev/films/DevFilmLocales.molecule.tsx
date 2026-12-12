import {
  devFilmLocaleUrl,
  type DevFilm,
} from '../../../../application/dev-films/dev-films.contract';
import styles from './DevFilmsPage.module.css';

type Locale = NonNullable<DevFilm['locales']>[number];

export function DevFilmLocalesMolecule({
  film,
  selectedId,
  time,
  onSelect,
}: {
  film: DevFilm;
  selectedId: Locale['id'] | undefined;
  time: number;
  onSelect: (locale: Locale) => void;
}) {
  return (
    <section aria-label='Język filmu'>
      <h3>Język filmu</h3>
      <p>Wybierz język. Link zachowuje bieżący moment filmu.</p>
      <div className={styles.actions}>
        {film.locales?.map(locale => {
          return (
            <a
              key={locale.id}
              href={devFilmLocaleUrl(film, locale.id, time)}
              className={`${styles.link} ${styles.languageLink}`}
              aria-current={selectedId === locale.id ? 'true' : undefined}
              onClick={event => {
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                ) {
                  return;
                }
                event.preventDefault();
                if (selectedId !== locale.id) {
                  onSelect(locale);
                }
              }}>
              {locale.id.toUpperCase()}
            </a>
          );
        })}
      </div>
    </section>
  );
}
