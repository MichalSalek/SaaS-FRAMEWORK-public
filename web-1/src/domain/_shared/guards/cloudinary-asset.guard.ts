// cloudinary-asset.guard.ts
// Shared ownership gate for the cloud file behind EVERY surface that accepts an `asset_url` from
// the client. Today: gallery work (gallery-create.operation), visit result photo
// (visit-result-photo.operations), stylist profile photo (account-avatar.operations), person avatar
// (user-avatar.operations), salon logo (salon-logo.operations), client session photo
// (session-container-add-upload.operation). The list is explicit on purpose (the header once said
// "EVERY" while naming two). A new surface or a table storing such an address: call from here, add
// it to this list (guard: audit:asset-ownership) and to both delete gates (gallery-cloudinary-cleanup,
// deleteAssetFromVendor_IO).
//
// DECISION: this lives in `_shared` because the gate started as a private function for visit
// photos, and the stylist profile photo (2026-09-09) is a second surface with EXACTLY the same
// vector (browser upload -> the backend receives only the address -> the `public_id` used to delete
// the file is derived from it). Two copies of a security check mean one gets the fix and one not.

import { DB_CLIENT } from '@app/db/db.client';
import { runWithConcurrency } from '@app/utils/concurrency.utils';
import type { Prisma } from '../../../prisma/js-client';
import {
  assetUrlReferencesPublicId,
  extractPublicIdFromUrl,
} from '@app/cloudinary/cloudinary-url.utils';

/**
 * Is the file behind this `asset_url` already held by ANOTHER account?
 *
 * DECISION: compare by `public_id`, NOT by URL. The first version matched the URL literal and was
 * bypassable: cloud deletion works on a `public_id` derived from the URL, and one `public_id` has
 * many spellings (`.../victim.jpg?x=1` and `.../upload/w_1/v123/victim.jpg` point at the same file
 * as `.../upload/v123/victim.jpg`), so submitting a variant passed the gate and deleted someone
 * else's photo. The decision is equality of the identifier derived from BOTH sides (attacker and
 * row), never a literal match (see the DECISION at the query below). A URL without a `public_id`
 * is rejected: if we cannot say what it points at, we cannot say it is not foreign (fail-closed).
 */
export type AssetOwnershipVerdict = 'OWN' | 'FOREIGN' | 'UNRECOGNIZED_URL';

/**
 * DECISION: the gate's index reads run first and a hit answers at once; the NULL-row reads
 * follow only when the index found nobody, at most this many reads in flight. All eleven used to
 * start together, and outside a transaction that took every connection of the pool on each
 * photo write. Pinned by cloudinary-asset.guard.reads.test.ts.
 */
const GATE_READ_CONCURRENCY = 3;

export const findForeignAssetOwner = async (
  assetUrl: string,
  principal: string | { userId: string },
  tx?: Prisma.TransactionClient
): Promise<AssetOwnershipVerdict> => {
  const publicId = extractPublicIdFromUrl(assetUrl);
  if (publicId === null) {
    // Stays fail-closed (if we cannot say what it points at, we cannot say it is not foreign),
    // but the cause is distinguished: accusing a stylist of taking someone else's file when she
    // gave an unsupported format sent the diagnosis the wrong way.
    return 'UNRECOGNIZED_URL';
  }

  const db = tx ?? DB_CLIENT.use;

  // Existing gallery and visit callers identify the owned stylist account; new callers
  // identify the authenticated person. Membership in someone else's salon grants no ownership.
  const account =
    typeof principal === 'string'
      ? await db.stylistAccount.findUnique({
          where: { account_id: principal },
          select: { created_by_user_id: true },
        })
      : await db.stylistAccount.findUnique({
          where: { created_by_user_id: principal.userId },
          select: { account_id: true },
        });
  const userId =
    typeof principal === 'string'
      ? account && 'created_by_user_id' in account
        ? account.created_by_user_id
        : null
      : principal.userId;
  // A missing legacy account is handled by the caller. With no known user,
  // every user and salon-logo reference remains foreign.
  const stylistAccountId =
    typeof principal === 'string'
      ? principal
      : account && 'account_id' in account
        ? account.account_id
        : '';

  // DECISION: TWO PATHS, BOTH REQUIRED. PATH A (index): `public_id` is filled on write, so "does
  // anyone else hold this file" is a plain index read (0.461 ms vs 87.1 ms per table at 200k rows
  // when the whole address column was pulled and compared in code).
  //
  // PATH B (rows with `public_id IS NULL`) must not be cut "because the backfill finished": a row
  // from which an identifier CANNOT be derived holds `NULL`, so path A does not see it, and the
  // index alone would recreate the HIGH hole (a victim stored non-canonically drops out of the
  // comparison, the gate compares an EMPTY SET, says OWN, and the attacker takes someone else's
  // file). Rationale: SCHEMA_DECISIONS.md#asset-public-id.
  //
  // Path B's cost is proportional to the number of UNPARSEABLE rows, not table size, and the
  // backfill reports that number (`scripts/backfill-asset-public-id.ts`). If it grows, it signals
  // a hole in `extractPublicIdFromUrl`, not an invitation to remove the check.
  const indexedHits = await runWithConcurrency<() => Promise<unknown>, unknown>(
    [
      () =>
        db.galleryRecord.findFirst({
          where: {
            created_by_account_id: { not: stylistAccountId },
            public_id: publicId,
          },
          select: { gallery_record_id: true },
        }),
      () =>
        db.visitResultPhoto.findFirst({
          where: {
            stylist_account_id: { not: stylistAccountId },
            public_id: publicId,
          },
          select: { id: true },
        }),
      () =>
        db.stylistAccount.findFirst({
          where: {
            account_id: { not: stylistAccountId },
            avatar_public_id: publicId,
          },
          select: { account_id: true },
        }),
      () =>
        db.user.findFirst({
          where: {
            ...(userId ? { id: { not: userId } } : {}),
            avatar_public_id: publicId,
          },
          select: { id: true },
        }),
      () =>
        db.stylistAccount.findFirst({
          where: {
            ...(userId ? { created_by_user_id: { not: userId } } : {}),
            salon_logo_public_id: publicId,
          },
          select: { account_id: true },
        }),
      // The client's own session photos. A row held by ANOTHER person makes the file foreign, so
      // nobody can register a client's upload as gallery, avatar or visit photo and delete it by
      // removing that. `public_id` is NOT NULL on this table (add-upload refuses a URL without
      // one), so there is no slower unparsed path to keep.
      () =>
        db.sessionContainerUpload.findFirst({
          where: {
            ...(userId ? { uploaded_by_user_id: { not: userId } } : {}),
            public_id: publicId,
          },
          select: { id: true },
        }),
    ],
    GATE_READ_CONCURRENCY,
    read => read()
  );
  if (indexedHits.some(hit => hit != null)) {
    return 'FOREIGN';
  }

  const unparsedLists = await runWithConcurrency<
    () => Promise<Array<string | null>>,
    Array<string | null>
  >(
    [
      async () =>
        (
          await db.galleryRecord.findMany({
            where: {
              created_by_account_id: { not: stylistAccountId },
              public_id: null,
            },
            select: { asset_url: true },
          })
        ).map(row => row.asset_url),
      async () =>
        (
          await db.visitResultPhoto.findMany({
            where: {
              stylist_account_id: { not: stylistAccountId },
              public_id: null,
            },
            select: { asset_url: true },
          })
        ).map(row => row.asset_url),
      async () =>
        (
          await db.user.findMany({
            where: {
              ...(userId ? { id: { not: userId } } : {}),
              avatar_url: { not: null },
              avatar_public_id: null,
            },
            select: { avatar_url: true },
          })
        ).map(row => row.avatar_url),
      async () =>
        (
          await db.stylistAccount.findMany({
            where: {
              ...(userId ? { created_by_user_id: { not: userId } } : {}),
              salon_logo_url: { not: null },
              salon_logo_public_id: null,
            },
            select: { salon_logo_url: true },
          })
        ).map(row => row.salon_logo_url),
      // The profile photo is the third place where a file URL LIVES, so it must protect the same
      // way as the other two; otherwise someone else's avatar would be the only appropriable file.
      async () =>
        (
          await db.stylistAccount.findMany({
            where: {
              account_id: { not: stylistAccountId },
              avatar_url: { not: null },
              avatar_public_id: null,
            },
            select: { avatar_url: true },
          })
        ).map(row => row.avatar_url),
    ],
    GATE_READ_CONCURRENCY,
    read => read()
  );

  // DECISION: an UNRECOGNISED row counts as FOREIGN. Its address CONTAINS our identifier and we
  // cannot decompose it, so we cannot rule out that it points elsewhere either; uncertainty is
  // resolved in favour of the file's owner. The rule lives in `assetUrlReferencesPublicId`, shared
  // with the reference check at deletion so the two do not drift apart again.
  const unparsedUrls = unparsedLists
    .flat()
    .filter((url): url is string => typeof url === 'string');

  const isForeign = unparsedUrls.some(url =>
    assetUrlReferencesPublicId(url, publicId)
  );
  return isForeign ? 'FOREIGN' : 'OWN';
};
