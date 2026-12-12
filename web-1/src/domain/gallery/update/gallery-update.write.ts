import type { Prisma } from '../../../prisma/js-client';
import { nextConversationActivity } from '@domain/session-container/session-activity.clock';
import { sessionActivityTargetPath } from '@domain/session-container/session-activity.target';

/** Stored fallback for the inbox preview line; the card itself is rendered from `kind`. */
export const GALLERY_UPDATE_MESSAGE_CONTENT = 'Nowe prace w galerii';

export const galleryUpdateEventKey = (updateId: string, pairId: string) =>
  `GALLERY_UPDATE:${updateId}:${pairId}`;

/**
 * One conversation card for the stylist's new photos of the day. The caller holds the client User
 * (FOR KEY SHARE) before this call; the pair lock comes from nextConversationActivity.
 * DECISION: a card that already exists is left alone (no re-arm, no second bump), so a retried chunk or
 * the backstop job does not notify a client a second time. Returns whether a card was written.
 * Test: tests/postgres/gallery-update.pg.test.ts (covers a replayed fan-out, the backstop run and two
 * fan-outs of one card started together).
 */
export const writeGalleryUpdateActivity = async (
  tx: Prisma.TransactionClient,
  input: {
    galleryUpdateId: string;
    pairId: string;
    stylistAccountId: string;
    actorUserId: string;
    actorName: string | null;
  }
): Promise<boolean> => {
  const eventKey = galleryUpdateEventKey(input.galleryUpdateId, input.pairId);
  // The pair lock comes first, so a second fan-out of the same card (post-response kick racing the
  // backstop job) waits here and then sees the committed card instead of hitting the unique key.
  const activityAt = await nextConversationActivity(tx, input.pairId);
  const existing = await tx.stylistClientMessage.findUnique({
    where: { event_key: eventKey },
    select: { id: true },
  });
  if (existing) {
    return false;
  }
  const pair = await tx.clientStylistPair.findFirst({
    where: {
      id: input.pairId,
      stylist_account_id: input.stylistAccountId,
      status: 'ACTIVE',
      client_user: { is_active: true },
    },
    select: { id: true, client_user_id: true, client_hidden_at: true },
  });
  if (!pair) {
    return false;
  }
  const message = await tx.stylistClientMessage.create({
    data: {
      pair_id: pair.id,
      sender_type: 'STYLIST',
      kind: 'GALLERY_UPDATE',
      gallery_update_id: input.galleryUpdateId,
      event_key: eventKey,
      content: GALLERY_UPDATE_MESSAGE_CONTENT,
      created_at: activityAt,
      activity_at: activityAt,
    },
    select: { id: true },
  });
  await tx.clientStylistPair.update({
    where: { id: pair.id },
    data: { last_message_at: activityAt },
  });
  // DECISION: hide = mute, as for every conversation activity: the card is written, the bell and the
  // push are not.
  const muted = pair.client_hidden_at !== null;
  const notification = muted
    ? null
    : await tx.notification.upsert({
        where: {
          user_id_dedup_key: {
            user_id: pair.client_user_id,
            dedup_key: eventKey,
          },
        },
        create: {
          user_id: pair.client_user_id,
          recipient_role: 'CLIENT',
          type: 'MESSAGE_RECEIVED',
          dedup_key: eventKey,
          actor_user_id: input.actorUserId,
          actor_name: input.actorName,
          target_path: sessionActivityTargetPath(pair.id),
          activity_kind: 'GALLERY_UPDATE',
          created_at: activityAt,
        },
        update: {},
        select: { id: true },
      });
  await tx.sessionActivityOutbox.upsert({
    where: { event_key: eventKey },
    update: {},
    create: {
      event_key: eventKey,
      pair_id: pair.id,
      gallery_update_id: input.galleryUpdateId,
      message_id: message.id,
      recipient_user_id: pair.client_user_id,
      kind: 'GALLERY_UPDATE',
      notification_id: notification?.id ?? null,
      status: muted ? 'SUPPRESSED' : 'PENDING',
    },
  });
  return true;
};
