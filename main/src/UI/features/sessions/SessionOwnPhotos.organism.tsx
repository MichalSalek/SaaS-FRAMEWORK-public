// UI/features/sessions/SessionOwnPhotos.organism.tsx
// „Twoje zdjęcia” in the client's session: her own photos (a Pinterest or Instagram screenshot)
// next to the stylist's gallery photos. Open session: label, count, hint, the tiles and the add
// button. Finished session: the tiles only, or nothing when there are none.
//
// DECISION: the file input has NO `capture` attribute, so the phone offers the camera OR the
// gallery. The input is hidden and the visible button opens it; its value is cleared after each
// pick so the same file can be chosen again after a failure.

import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import { CameraPlusIcon } from '@phosphor-icons/react';
import type { SessionContainerClientUploadDTO } from '@kernel/models/session-container/session-container.dto';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { ACCEPTED_IMAGE_ACCEPT_ATTR } from '../../shared/image/imageUpload.config';
import { SessionOwnPhotoGridMolecule } from './SessionOwnPhotoGrid.molecule';
import styles from './SessionOwnPhotos.module.css';

export function SessionOwnPhotosOrganism({
  uploads,
  max,
  editable,
  isUploading,
  onAdd,
  onRemove,
  isRemoving,
}: {
  uploads: SessionContainerClientUploadDTO[];
  /** The limit of own photos per session. */
  max: number;
  /** The session is open for edits: the add button and the remove controls show. */
  editable: boolean;
  isUploading: boolean;
  onAdd: (file: File) => void;
  onRemove: (uploadId: string) => void;
  isRemoving: (uploadId: string) => boolean;
}) {
  const t = useTranslations('pages.sessions');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const atLimit = uploads.length >= max;

  if (!editable && uploads.length === 0) {
    return null;
  }

  return (
    <section className={styles.block}>
      <div className={styles.header}>
        <h2 className={styles.label} data-app-section-title=''>
          {t('ownPhotosLabel')}
        </h2>
        <span className={styles.count}>
          {t('ownPhotosCount', { count: uploads.length, max })}
        </span>
      </div>
      {editable && <p className={styles.hint}>{t('ownPhotosHint')}</p>}

      {uploads.length > 0 && (
        <SessionOwnPhotoGridMolecule
          viewer='CLIENT'
          uploads={uploads}
          removal={
            editable
              ? {
                  label: t('ownPhotosRemove'),
                  onRemove,
                  isPending: isRemoving,
                }
              : undefined
          }
        />
      )}

      {editable && (
        <>
          <ButtonAtom
            variant='outlined'
            size='md'
            icon={<CameraPlusIcon />}
            className={`${styles.addButton} press-feedback`}
            disabled={atLimit}
            loading={isUploading}
            onClick={() => inputRef.current?.click()}>
            {isUploading ? t('ownPhotosUploading') : t('ownPhotosAdd')}
          </ButtonAtom>
          {atLimit && (
            <p className={styles.limit} role='status'>
              {t('ownPhotosLimitReached', { max })}
            </p>
          )}
          <input
            ref={inputRef}
            className={styles.fileInput}
            type='file'
            accept={ACCEPTED_IMAGE_ACCEPT_ATTR}
            tabIndex={-1}
            aria-hidden='true'
            data-testid='own-photo-input'
            onChange={event => {
              const file = event.target.files?.[0];
              if (file && !atLimit) {
                onAdd(file);
              }
              event.target.value = '';
            }}
          />
        </>
      )}
    </section>
  );
}
