import { DB_CLIENT } from '@app/db/db.client';
import { cleanupCloudinaryAssets } from '@domain/gallery/operations/gallery-cloudinary-cleanup';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

/**
 * Cloud-file cleanup for the client's own session photos (SessionContainerUpload).
 *
 * Same pattern as gallery delete and visit photos: the rows go first (here or through the cascade), the cloud
 * delete runs after that, best-effort and fire-and-forget. cleanupCloudinaryAssets re-checks that no other row still
 * references a file, and is dormant while the backend's cloud credentials are empty (production today), so a skipped
 * delete only leaves a file, never breaks a caller.
 */

const EXPIRED_UPLOAD_BATCH = 500;
// A sweep run clears at most this many batches; the next scheduled run continues.
const MAX_EXPIRED_UPLOAD_BATCHES = 20;

/**
 * Deletes the uploads of EXPIRED sessions (rows first, in their own transaction per batch), then asks the cloud to
 * delete the files. Idempotent and self-healing: it selects by state, not by "just transitioned", so a run that failed
 * halfway is finished by the next one. An EXPIRED session is never reactivated and add-upload refuses it, so nothing
 * can race a new upload in. CLOSED sessions keep theirs: the stylist's archive of a shared session shows them.
 * Throws on a database error; the caller (the expiry sweep) reports it.
 */
export const deleteExpiredSessionUploads_IO = async (): Promise<number> => {
  let deleted = 0;
  for (let batch = 0; batch < MAX_EXPIRED_UPLOAD_BATCHES; batch++) {
    const rows = await DB_CLIENT.use.sessionContainerUpload.findMany({
      where: {
        session: {
          lifecycle_state: SessionContainerLifecycleStateValue.EXPIRED,
        },
      },
      select: { id: true, asset_url: true },
      take: EXPIRED_UPLOAD_BATCH,
    });
    if (rows.length === 0) {
      break;
    }
    const removed = await DB_CLIENT.use.sessionContainerUpload.deleteMany({
      where: { id: { in: rows.map(row => row.id) } },
    });
    deleted += removed.count;
    cleanupCloudinaryAssets(rows.map(row => row.asset_url));
    if (rows.length < EXPIRED_UPLOAD_BATCH) {
      break;
    }
  }
  return deleted;
};
