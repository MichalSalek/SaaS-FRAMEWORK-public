// UI/features/sessions/SessionOwnPhotoGrid.molecule.tsx
// The client's own photos of one session as a row of square tiles; a tap opens the photo larger
// in a dialog. Shared by the client's block („Twoje zdjęcia”) and the stylist's read-only block
// („Zdjęcia od klientki”).
//
// DECISION: an own photo is NOT a gallery record, so a tap never goes to the photo detail page
// (`onOpenPhoto(galleryRecordId)` is for gallery records only). It opens the file itself in the
// existing dialog primitive, whole (no crop), because a screenshot is tall and the tile crops it.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from '@phosphor-icons/react';
import type { SessionContainerClientUploadDTO } from '@kernel/models/session-container/session-container.dto';
import {
  getCloudinaryFrameSrcSet,
  getCloudinaryFrameUrl,
  getCloudinaryThumbUrl,
} from '../../../application/cloudinary/cloudinary-url.utils';
import { AppDialogAtom } from '../../primitives/AppDialog.atom';
import styles from './SessionOwnPhotos.module.css';

/* The row has three columns at most (the limit of own photos), so a tile is a third of the
 * screen column, which stops growing at 720px. */
const TILE_SIZES = '(min-width: 768px) 240px, 34vw';
const VIEWER_WIDTH = 1200;

export interface OwnPhotoRemoval {
  label: string;
  onRemove: (uploadId: string) => void;
  isPending: (uploadId: string) => boolean;
}

export function SessionOwnPhotoGridMolecule({
  uploads,
  viewer,
  removal,
}: {
  uploads: SessionContainerClientUploadDTO[];
  /** Whose photos these are to the reader: the client's own, or the client's seen by her stylist. */
  viewer: 'CLIENT' | 'STYLIST';
  /** Only in the client's own open session: each tile carries a control that takes it out. */
  removal?: OwnPhotoRemoval | undefined;
}) {
  const t = useTranslations('pages.sessions');
  const [openId, setOpenId] = useState<string | null>(null);
  const openedIndex = uploads.findIndex(upload => upload.id === openId);
  const opened = openedIndex >= 0 ? uploads[openedIndex] : undefined;
  // Every tile has its own name with its number: a screen reader hears "Twoje zdjęcie 2", not the
  // same sentence three times.
  const altOf = (index: number) =>
    viewer === 'CLIENT'
      ? t('ownPhotosAltClient', { n: index + 1 })
      : t('ownPhotosAltStylist', { n: index + 1 });

  return (
    <>
      <ul className={styles.grid}>
        {uploads.map((upload, index) => (
          <li key={upload.id} className={styles.tile}>
            <OwnPhotoTile
              upload={upload}
              alt={altOf(index)}
              onOpen={() => setOpenId(upload.id)}
              removal={removal}
            />
          </li>
        ))}
      </ul>
      <AppDialogAtom
        open={opened !== undefined}
        onOpenChange={open => {
          if (!open) {
            setOpenId(null);
          }
        }}>
        {opened !== undefined && (
          <AppDialogAtom.Content title={altOf(openedIndex)}>
            <AppDialogAtom.Body>
              <img
                src={getCloudinaryThumbUrl(opened.asset_url, VIEWER_WIDTH)}
                alt={altOf(openedIndex)}
                className={styles.viewerImage}
              />
            </AppDialogAtom.Body>
          </AppDialogAtom.Content>
        )}
      </AppDialogAtom>
    </>
  );
}

/* The BUTTON owns the square, so the tile has its size before the image arrives and after it
 * fails; the neutral fill is then the placeholder. */
function OwnPhotoTile({
  upload,
  alt,
  onOpen,
  removal,
}: {
  upload: SessionContainerClientUploadDTO;
  alt: string;
  onOpen: () => void;
  removal: OwnPhotoRemoval | undefined;
}) {
  const [imgError, setImgError] = useState(false);
  const removing = removal?.isPending(upload.id) ?? false;
  return (
    <div className={styles.frame} data-removing={removing || undefined}>
      <button
        type='button'
        className={`${styles.photoButton} press-feedback`}
        aria-label={alt}
        onClick={onOpen}>
        {!imgError && (
          <img
            src={getCloudinaryFrameUrl(upload.asset_url, '1:1', 400)}
            srcSet={getCloudinaryFrameSrcSet(upload.asset_url, '1:1')}
            sizes={TILE_SIZES}
            alt=''
            className={styles.photoImage}
            loading='lazy'
            onError={() => setImgError(true)}
          />
        )}
      </button>
      {/* A sibling of the photo button, never inside it. */}
      {removal !== undefined && (
        <button
          type='button'
          className={styles.removeButton}
          aria-label={removal.label}
          title={removal.label}
          disabled={removing}
          aria-busy={removing || undefined}
          onClick={() => removal.onRemove(upload.id)}>
          <XIcon size={16} weight='bold' aria-hidden='true' />
        </button>
      )}
    </div>
  );
}
