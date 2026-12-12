import { DB_CLIENT } from '@app/db/db.client';
import { acquireAdvisoryXactLock } from '@app/db/lock-rows';
import { galleryUpdateDayKey } from '@kernel/domain/gallery/gallery-update.config';

export type GalleryUpdateAttachResult =
  | { attached: false }
  | { attached: true; galleryUpdateId: string; opened: boolean };

/**
 * Put a newly stored gallery photo on the stylist's card for today. Runs after the create transaction
 * commits, so a failure here never fails the upload.
 * DECISION: only a photo created TODAY (platform time zone) and not on any card yet joins. That keeps the
 * create operation untouched: its duplicate branch returns an older record, which either is already on a
 * card (unique gallery_record_id) or belongs to an earlier day and is not news. The advisory lock per
 * stylist serializes two parallel uploads opening the same day.
 */
export const attachGalleryRecordToUpdate_IO = async (input: {
  galleryRecordId: string;
  stylistAccountId: string;
  now?: Date;
}): Promise<GalleryUpdateAttachResult> => {
  const now = input.now ?? new Date();
  const dayKey = galleryUpdateDayKey(now);
  return DB_CLIENT.use.$transaction(async tx => {
    await acquireAdvisoryXactLock(
      tx,
      `gallery-update:${input.stylistAccountId}`
    );
    const record = await tx.galleryRecord.findFirst({
      where: {
        gallery_record_id: input.galleryRecordId,
        created_by_account_id: input.stylistAccountId,
        is_hidden: false,
      },
      select: {
        created_at: true,
        gallery_update_photo: { select: { gallery_update_id: true } },
      },
    });
    if (
      !record ||
      record.gallery_update_photo ||
      galleryUpdateDayKey(record.created_at) !== dayKey
    ) {
      return { attached: false } as const;
    }
    const existing = await tx.galleryUpdate.findUnique({
      where: {
        stylist_account_id_day_key: {
          stylist_account_id: input.stylistAccountId,
          day_key: dayKey,
        },
      },
      select: { id: true },
    });
    const update =
      existing ??
      (await tx.galleryUpdate.create({
        data: {
          stylist_account_id: input.stylistAccountId,
          day_key: dayKey,
          opened_at: now,
          last_added_at: now,
        },
        select: { id: true },
      }));
    await tx.galleryUpdatePhoto.create({
      data: {
        gallery_update_id: update.id,
        gallery_record_id: input.galleryRecordId,
        added_at: now,
      },
    });
    if (existing) {
      await tx.galleryUpdate.update({
        where: { id: existing.id },
        data: { last_added_at: now },
      });
    }
    return {
      attached: true,
      galleryUpdateId: update.id,
      opened: existing === null,
    } as const;
  });
};
