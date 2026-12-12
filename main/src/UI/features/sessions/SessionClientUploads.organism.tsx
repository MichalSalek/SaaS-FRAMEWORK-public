// UI/features/sessions/SessionClientUploads.organism.tsx
// The stylist's read-only block „Zdjęcia od klientki”: the photos the client added herself.
// Rendered under the stylist gallery photos she chose; nothing when there are none.

import { useTranslations } from 'next-intl';
import type { SessionContainerClientUploadDTO } from '@kernel/models/session-container/session-container.dto';
import { SessionOwnPhotoGridMolecule } from './SessionOwnPhotoGrid.molecule';
import styles from './SessionOwnPhotos.module.css';

export function SessionClientUploadsOrganism({
  uploads,
}: {
  uploads: SessionContainerClientUploadDTO[];
}) {
  const t = useTranslations('pages.sessions');
  if (uploads.length === 0) {
    return null;
  }
  return (
    <section className={styles.block}>
      <div className={styles.header}>
        <h2 className={styles.label} data-app-section-title=''>
          {t('ownPhotosStylistLabel')}
        </h2>
      </div>
      <SessionOwnPhotoGridMolecule uploads={uploads} viewer='STYLIST' />
    </section>
  );
}
