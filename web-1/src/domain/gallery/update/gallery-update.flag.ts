import { DB_CLIENT } from '@app/db/db.client';
import { STYLIST_PUBLICLY_VISIBLE } from '@domain/account/account.config';
import { getFeatureFlags } from '@app/feature-flags/feature-flags.cache';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';

/** Runtime switch of the "new photos" conversation cards (never a build-time flag). */
export const isGalleryUpdateMessagingEnabled_IO = async (): Promise<boolean> =>
  (await getFeatureFlags()).get(
    FEATURE_FLAG_KEYS.GALLERY_UPDATE_MESSAGES_ENABLED
  ) ?? false;

/** Whether the stylist has a live connection the day's card can reach (drives the upload hint only). */
export const hasConnectedClients_IO = async (
  stylistAccountId: string
): Promise<boolean> =>
  (await DB_CLIENT.use.clientStylistPair.findFirst({
    where: {
      stylist_account_id: stylistAccountId,
      status: 'ACTIVE',
      client_user: { is_active: true },
      // Same stylist gate as the fan-out: a stylist hidden from clients writes no card.
      stylist_account: STYLIST_PUBLICLY_VISIBLE,
    },
    select: { id: true },
  })) !== null;
