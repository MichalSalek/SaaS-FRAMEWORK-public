// "New photos" conversation card (owner): one card a day per conversation; every thumbnail
// opens that single photo, the title opens the newest one. Both roles use PHOTO_DETAIL, which renders
// the stylist's own view or the client's view from the session role.
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type {
  MessagingMessageDTO,
  MessagingThreadMeta,
} from '@kernel/models/messaging/messaging.dto';
import { trackFlowStep } from '../../../application/analytics/flow-events';
import { buildRoute } from '../../../application/routing/buildRoute';
import { AppLinkAtom } from '../../components/AppLink/AppLink.atom';
import styles from './MessageThreadPage.module.css';

export function GalleryUpdateCardMolecule({
  message,
  viewerSide,
}: {
  message: MessagingMessageDTO;
  viewerSide: MessagingThreadMeta['viewer_side'] | null;
}) {
  const t = useTranslations('pages.messaging');
  const isStylist = viewerSide === 'STYLIST';
  const preview = message.gallery_preview;
  // 0 when the photos are no longer visible: the plural "other" form reads right without a number.
  const count = preview?.total_count ?? 0;
  const title = isStylist
    ? t('galleryUpdateStylist', { count })
    : t('galleryUpdateClient', { count });
  const newest = preview?.photos[0];
  const opened = () =>
    trackFlowStep('message', 'gallery_update_opened', {
      viewer: isStylist ? 'stylist' : 'client',
      measurement_version: 1,
    });
  if (!preview || !newest) {
    return <span className={styles.bubbleText}>{title}</span>;
  }
  const remaining = preview.total_count - preview.photos.length;
  return (
    <span className={styles.galleryCard}>
      <AppLinkAtom
        className={styles.galleryCardTitle}
        href={buildRoute(ROUTES_FRONT.PHOTO_DETAIL, { id: newest.id })}
        onClick={opened}>
        {title}{' '}
        <span className={styles.galleryUpdateCount}>
          ({t('galleryUpdateCount', { count: preview.total_count })})
        </span>
      </AppLinkAtom>
      <span className={styles.sessionThumbnails}>
        {preview.photos.map(photo => (
          <AppLinkAtom
            key={photo.id}
            href={buildRoute(ROUTES_FRONT.PHOTO_DETAIL, { id: photo.id })}
            aria-label={t('galleryUpdateOpenPhoto')}
            onClick={opened}>
            <Image
              src={photo.thumbnail_url}
              alt=''
              width={48}
              height={48}
              unoptimized
              loading='lazy'
            />
          </AppLinkAtom>
        ))}
        {remaining > 0 && <span>+{remaining}</span>}
      </span>
      {isStylist && (
        <span className={styles.galleryUpdateHint}>
          {t('galleryUpdateStylistHint')}
        </span>
      )}
    </span>
  );
}
