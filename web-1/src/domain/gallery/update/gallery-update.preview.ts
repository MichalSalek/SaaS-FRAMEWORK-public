import { DB_CLIENT } from '@app/db/db.client';
import { GALLERY_UPDATE_POLICY } from '@kernel/domain/gallery/gallery-update.config';
import type { MessagingMessageDTO } from '@kernel/models/messaging/messaging.dto';
import { STYLIST_PUBLICLY_VISIBLE } from '@domain/account/account.config';
import type { Prisma } from '../../../prisma/js-client';

/**
 * Resolve the photos of GALLERY_UPDATE cards at read time (no URL snapshots in messages), newest first.
 * The owner stylist sees every photo of her card. A client sees what /app/photo/[id] would open for her
 * now: not hidden, a publicly visible stylist, and either a live pair (pairActive, salon access already
 * applied by the caller) or a pinned photo. A card with nothing left to show keeps its text only.
 */
export const hydrateGalleryUpdatePreviews = async (
  messages: MessagingMessageDTO[],
  viewer: { stylistAccountId?: string; pairActive: boolean }
): Promise<MessagingMessageDTO[]> => {
  const ids = [
    ...new Set(
      messages.flatMap(message =>
        message.kind === 'GALLERY_UPDATE' && message.gallery_update_id
          ? [message.gallery_update_id]
          : []
      )
    ),
  ];
  if (!ids.length) {
    return messages;
  }
  const updates = await DB_CLIENT.use.galleryUpdate.findMany({
    where: { id: { in: ids } },
    take: ids.length,
    select: { id: true, stylist_account_id: true },
  });
  const ownerOf = new Map(updates.map(u => [u.id, u.stylist_account_id]));
  const clientVisible = {
    is_hidden: false,
    created_by_account: STYLIST_PUBLICLY_VISIBLE,
    ...(viewer.pairActive ? {} : { is_pinned: true }),
  } satisfies Prisma.GalleryRecordWhereInput;
  // All cards of one thread belong to the pair's stylist, so one visibility filter fits them all:
  // one count query and one row query per page instead of two per card.
  const ownCards = updates.every(
    u => u.stylist_account_id === viewer.stylistAccountId
  );
  const where = {
    gallery_update_id: { in: updates.map(u => u.id) },
    ...(ownCards ? {} : { gallery_record: clientVisible }),
  } satisfies Prisma.GalleryUpdatePhotoWhereInput;
  const [rows, counts] = await Promise.all([
    DB_CLIENT.use.galleryUpdatePhoto.findMany({
      where,
      orderBy: [{ added_at: 'desc' }, { gallery_record_id: 'desc' }],
      select: {
        gallery_update_id: true,
        gallery_record: {
          select: { gallery_record_id: true, asset_url: true },
        },
      },
    }),
    DB_CLIENT.use.galleryUpdatePhoto.groupBy({
      by: ['gallery_update_id'],
      where,
      _count: { _all: true },
    }),
  ]);
  const totalOf = new Map(
    counts.map(c => [c.gallery_update_id, c._count._all])
  );
  const previews = new Map<
    string,
    { photos: Array<{ id: string; thumbnail_url: string }>; total: number }
  >();
  for (const row of rows) {
    const preview = previews.get(row.gallery_update_id) ?? {
      photos: [],
      total: totalOf.get(row.gallery_update_id) ?? 0,
    };
    if (preview.photos.length < GALLERY_UPDATE_POLICY.PREVIEW_PHOTOS) {
      preview.photos.push({
        id: row.gallery_record.gallery_record_id,
        thumbnail_url: row.gallery_record.asset_url,
      });
    }
    previews.set(row.gallery_update_id, preview);
  }
  return messages.map(message => {
    if (message.kind !== 'GALLERY_UPDATE' || !message.gallery_update_id) {
      return message;
    }
    const preview = previews.get(message.gallery_update_id);
    if (!ownerOf.has(message.gallery_update_id) || !preview?.photos.length) {
      return { ...message, gallery_preview: null };
    }
    return {
      ...message,
      gallery_preview: { photos: preview.photos, total_count: preview.total },
    };
  });
};
