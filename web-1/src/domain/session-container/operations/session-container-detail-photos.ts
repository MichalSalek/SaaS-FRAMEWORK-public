import { resolvePersonAvatarUrl } from '@kernel/domain/user/avatar.policy';
import type { SessionContainerPhoto as PrismaSessionContainerPhoto } from '@kernel/models/db_models.generated.dto';
import type {
  PhotoWithOptionalGalleryRecord,
  SessionViewerSide,
} from './session-container-shared.operations';

/**
 * Read-side hydration of a session's gallery photos (split out of loadSessionDetail_IO for ESLint max-lines).
 * Pure: the caller has already read the photo rows and their gallery records.
 */

type HydratedGalleryRecord = {
  gallery_record_id: string;
  asset_url: string;
  nail_length: NonNullable<
    PhotoWithOptionalGalleryRecord['gallery_record_data']
  >['nail_length'];
  is_pinned: boolean;
  created_by_account_id: string;
  is_hidden: boolean;
  created_by_account: {
    account_id: string;
    display_name: string | null;
    business_name: string | null;
    vanity_url: string | null;
    created_by_user: Parameters<typeof resolvePersonAvatarUrl>[0];
  };
};

export const maskAndMapSessionPhotos = (
  photosWithRecord: PrismaSessionContainerPhoto[],
  recordMap: ReadonlyMap<string, HydratedGalleryRecord>,
  sessionStylistAccountId: string | null,
  viewerSide: SessionViewerSide | undefined
): PhotoWithOptionalGalleryRecord[] => {
  // DECISION: a moderation-hidden record is masked for the client (read side), same as gallery-detail (is_hidden masked for
  // non-owners) and favorite. EVERY session record belongs to the session's stylist (add-photo enforces ownership), so the
  // "stylist viewer" == owner and sees her own hidden content (owner bypass); the client (default/'client') gets
  // gallery_record_data === null. It is the backstop for hide-AFTER-add: add-photo already rejects hidden records on entry, but a
  // record added legitimately and later taken down must disappear from the client's session too. is_hidden is stripped
  // explicitly (recData without it), or it would leak into galleryRecord in the DTO.
  const maskHidden = viewerSide !== 'stylist';
  return photosWithRecord.map(p => {
    const rec = recordMap.get(p.gallery_record_id);
    if (
      !rec ||
      ((maskHidden || rec.created_by_account_id !== sessionStylistAccountId) &&
        rec.is_hidden)
    ) {
      return { ...p, gallery_record_data: null };
    }
    return {
      ...p,
      gallery_record_data: {
        gallery_record_id: rec.gallery_record_id,
        asset_url: rec.asset_url,
        nail_length: rec.nail_length,
        is_pinned: rec.is_pinned,
        created_by_account_id: rec.created_by_account_id,
        author: {
          name:
            rec.created_by_account.display_name ??
            rec.created_by_account.business_name ??
            '',
          avatar_url: resolvePersonAvatarUrl(
            rec.created_by_account.created_by_user
          ),
          identifier:
            rec.created_by_account.vanity_url ??
            rec.created_by_account.account_id,
        },
      },
    };
  });
};
