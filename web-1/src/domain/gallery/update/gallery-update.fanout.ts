import { DB_CLIENT } from '@app/db/db.client';
import { TIME } from '@kernel/application/constants.config';
import { lockInOrder } from '@app/db/lock-rows';
import { withWriteTx } from '@app/db/with-write-tx';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { runAfterResponse } from '@app/runtime/run-after-response';
import { GALLERY_UPDATE_POLICY } from '@kernel/domain/gallery/gallery-update.config';
import { STYLIST_PUBLICLY_VISIBLE } from '@domain/account/account.config';
import { resolveSalonAccess_IO } from '@domain/pairing/salon-access.resolver';
import { processSessionActivityOutbox_IO } from '@domain/session-container/session-activity.outbox';
import { isGalleryUpdateMessagingEnabled_IO } from './gallery-update.flag';
import { writeGalleryUpdateActivity } from './gallery-update.write';

type FanoutPair = {
  id: string;
  client_user_id: string;
  salon_origin_account_id: string | null;
};

/** How long an unfinished fan-out stays eligible for the backstop job. */
const FANOUT_STALE_MS = 2 * TIME.MS_PER_DAY;

/**
 * Write the day's card into every active conversation of the stylist, chunk by chunk (keyset on the
 * pair id, one transaction per chunk), then deliver the pushes. Resumable: the cursor survives a crash
 * and the per-pair writer skips cards that already exist.
 */
export const fanOutGalleryUpdate_IO = async (
  galleryUpdateId: string
): Promise<{ written: number }> => {
  if (!(await isGalleryUpdateMessagingEnabled_IO())) {
    return { written: 0 };
  }
  const update = await DB_CLIENT.use.galleryUpdate.findUnique({
    where: { id: galleryUpdateId },
    select: {
      id: true,
      stylist_account_id: true,
      fanout_cursor: true,
      fanout_completed_at: true,
    },
  });
  if (!update || update.fanout_completed_at) {
    return { written: 0 };
  }
  const stylist = await DB_CLIENT.use.stylistAccount.findFirst({
    where: {
      account_id: update.stylist_account_id,
      ...STYLIST_PUBLICLY_VISIBLE,
    },
    select: {
      created_by_user_id: true,
      display_name: true,
      created_by_user: { select: { name: true } },
    },
  });
  let cursor = update.fanout_cursor;
  let written = 0;
  for (;;) {
    const pairs: FanoutPair[] = stylist
      ? await DB_CLIENT.use.clientStylistPair.findMany({
          where: {
            stylist_account_id: update.stylist_account_id,
            status: 'ACTIVE',
            client_user: { is_active: true },
            ...(cursor ? { id: { gt: cursor } } : {}),
          },
          orderBy: { id: 'asc' },
          take: GALLERY_UPDATE_POLICY.FANOUT_CHUNK,
          select: {
            id: true,
            client_user_id: true,
            salon_origin_account_id: true,
          },
        })
      : [];
    const eligible: FanoutPair[] = [];
    for (const pair of pairs) {
      // A salon pair needs live salon access, the same gate as the gallery itself.
      if (
        !pair.salon_origin_account_id ||
        (await resolveSalonAccess_IO(
          pair.client_user_id,
          update.stylist_account_id
        ))
      ) {
        eligible.push(pair);
      }
    }
    const last = pairs[pairs.length - 1]?.id ?? cursor;
    const done = pairs.length < GALLERY_UPDATE_POLICY.FANOUT_CHUNK;
    written += await withWriteTx(
      async tx => {
        let count = 0;
        if (stylist && eligible.length > 0) {
          await lockInOrder(
            tx,
            eligible.map(pair => ({
              table: 'User' as const,
              id: pair.client_user_id,
              mode: 'FOR KEY SHARE' as const,
            }))
          );
          for (const pair of eligible) {
            const wrote = await writeGalleryUpdateActivity(tx, {
              galleryUpdateId: update.id,
              pairId: pair.id,
              stylistAccountId: update.stylist_account_id,
              actorUserId: stylist.created_by_user_id,
              actorName:
                stylist.display_name?.trim() || stylist.created_by_user.name,
            });
            count += wrote ? 1 : 0;
          }
        }
        await tx.galleryUpdate.update({
          where: { id: update.id },
          data: {
            fanout_cursor: last,
            ...(done ? { fanout_completed_at: new Date() } : {}),
          },
        });
        return count;
        // A chunk is ~25 pair writes; Prisma's 5 s default is too tight for it under lock waits.
      },
      { timeoutMs: TIME.MS_PER_MINUTE / 2 }
    );
    cursor = last;
    if (done) {
      break;
    }
  }
  for (let round = 0; round < GALLERY_UPDATE_POLICY.MAX_KICK_ROUNDS; round++) {
    const result = await processSessionActivityOutbox_IO({
      galleryUpdateId: update.id,
    });
    if (result.scanned < 50) {
      break;
    }
  }
  return { written };
};

/** Backstop for the scheduled outbox job: fan-outs a crash or a cold instance left unfinished. */
export const processPendingGalleryFanouts_IO = async (): Promise<number> => {
  if (!(await isGalleryUpdateMessagingEnabled_IO())) {
    return 0;
  }
  const pending = await DB_CLIENT.use.galleryUpdate.findMany({
    where: {
      fanout_completed_at: null,
      opened_at: { gt: new Date(Date.now() - FANOUT_STALE_MS) },
    },
    orderBy: { opened_at: 'asc' },
    take: 10,
    select: { id: true },
  });
  let failed = 0;
  for (const update of pending) {
    // One broken card must not starve the others or the session outbox run after this.
    try {
      await fanOutGalleryUpdate_IO(update.id);
    } catch (error) {
      failed += 1;
      reportIssueBackend({
        namespace: 'GALLERY_UPDATE_FANOUT',
        message: 'Backstop fan-out of a gallery update card failed',
        payload: { galleryUpdateId: update.id, error },
        mode: 'error',
      });
    }
  }
  return pending.length - failed;
};

export const kickGalleryUpdateFanout = (galleryUpdateId: string): void => {
  runAfterResponse(async () => {
    try {
      await fanOutGalleryUpdate_IO(galleryUpdateId);
    } catch (error) {
      reportIssueBackend({
        namespace: 'GALLERY_UPDATE_FANOUT',
        message:
          'Post-response fan-out failed; the scheduled backstop resumes it',
        payload: { galleryUpdateId, error },
        mode: 'error',
      });
    }
  });
};
