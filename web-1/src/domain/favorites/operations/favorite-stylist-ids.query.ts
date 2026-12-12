import { withWriteTx } from '@app/db/with-write-tx';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { resolveSalonAccess_IO } from '@domain/pairing/salon-access.resolver';
import { success, failure } from '@kernel/application/result.types';
import { favoriteReadableRecordWhere } from './favorite-access';

import { STYLIST_FAVORITE_PAGE_SIZE as PAGE_SIZE } from '@kernel/domain/favorites/favorite.contracts';

export async function getStylistFavoriteIds_IO(
  userId: string,
  input: { stylist_account_id?: string; record_ids?: string[]; cursor?: string }
) {
  const { stylist_account_id: stylistId, record_ids: ids, cursor } = input;
  if (!stylistId) {
    return failure({
      type: 'VALIDATION_ERROR' as const,
      field: 'stylist_account_id',
      message: 'Required',
    });
  }
  if (
    ids &&
    (ids.length === 0 ||
      ids.length > PAGE_SIZE ||
      ids.includes('') ||
      cursor !== undefined)
  ) {
    return failure({
      type: 'VALIDATION_ERROR' as const,
      field: 'record_ids',
      message: 'Expected 1 to 100 record ids without a cursor',
    });
  }
  try {
    // Access and records must agree within one snapshot, including a concurrent explicit disconnect.
    // withWriteTx is the one door for an isolation level (nf/isolation-level-in-write-tx); for this read-only
    // snapshot its retry never fires.
    const rows = await withWriteTx(
      async tx => {
        const access = await resolveSalonAccess_IO(userId, stylistId, tx);
        return tx.favoriteGalleryRecord.findMany({
          where: {
            client_user_id: userId,
            ...(ids
              ? { gallery_record_id: { in: ids } }
              : cursor
                ? { gallery_record_id: { gt: cursor } }
                : {}),
            record: {
              created_by_account_id: stylistId,
              ...favoriteReadableRecordWhere({
                accessibleStylistIds: access ? [stylistId] : [],
              }),
            },
          },
          orderBy: { gallery_record_id: 'asc' },
          take: PAGE_SIZE + 1,
          select: { gallery_record_id: true },
        });
      },
      { isolationLevel: 'RepeatableRead' }
    );
    const gallery_record_ids = rows
      .slice(0, PAGE_SIZE)
      .map(row => row.gallery_record_id);
    return success({
      gallery_record_ids,
      next_cursor:
        rows.length > PAGE_SIZE
          ? (gallery_record_ids[PAGE_SIZE - 1] ?? null)
          : null,
    });
  } catch (error) {
    return databaseFailure('getStylistFavoriteIds_IO', error);
  }
}
