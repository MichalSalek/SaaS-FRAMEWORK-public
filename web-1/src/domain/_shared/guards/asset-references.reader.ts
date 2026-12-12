// asset-references.reader.ts
// "Is this cloud file still referenced by any row?", shared by the two paths that DELETE a file:
// the cleanup sink (gallery-cloudinary-cleanup) and the synchronous vendor delete
// (deleteAssetFromVendor_IO). The write-side gate asks a different question ("held by someone
// ELSE") and keeps its own reads in cloudinary-asset.guard.ts.
// asset-ownership-allow: READS of the reference tables by public_id, nothing is persisted here.

import { DB_CLIENT } from '@app/db/db.client';
import {
  assetUrlReferencesPublicId,
  extractPublicIdFromUrl,
} from '@app/cloudinary/cloudinary-url.utils';

export type AssetReferenceSource =
  | 'gallery'
  | 'visitPhoto'
  | 'stylistAvatar'
  | 'salonLogo'
  | 'userAvatar'
  | 'userImage'
  | 'sessionUpload';

/** Every place a file address lives. A new column that stores one has to be added here. */
export const ALL_ASSET_REFERENCE_SOURCES: readonly AssetReferenceSource[] = [
  'gallery',
  'visitPhoto',
  'stylistAvatar',
  'salonLogo',
  'userAvatar',
  'userImage',
  'sessionUpload',
];

/**
 * DECISION: `User.image` is written only by the sign-in provider and has no derived id column.
 * A value that starts with one of these exact `https://host/` prefixes is on the provider's host,
 * so it cannot name a file in our cloud and is left out of the read; any other value stays on the
 * in-code comparison. A new provider host missing here costs speed, never a wrong deletion.
 */
export const OAUTH_PROVIDER_IMAGE_PREFIXES: readonly string[] = [
  'https://lh3.googleusercontent.com/',
];

const IN_CHUNK = 500;

type Urls = ReadonlyArray<string | null>;

interface SourceReader {
  /** PATH A: which of these ids does the indexed column hold? */
  indexed: (ids: string[]) => Promise<Urls>;
  /** PATH B: addresses of rows that hold no derived id. */
  unparsed: () => Promise<Urls>;
}

const none = async (): Promise<Urls> => [];

const READERS: Record<AssetReferenceSource, SourceReader> = {
  gallery: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.galleryRecord.findMany({
          where: { public_id: { in: ids } },
          select: { public_id: true },
        })
      ).map(row => row.public_id),
    unparsed: async () =>
      (
        await DB_CLIENT.use.galleryRecord.findMany({
          where: { public_id: null },
          select: { asset_url: true },
        })
      ).map(row => row.asset_url),
  },
  visitPhoto: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.visitResultPhoto.findMany({
          where: { public_id: { in: ids } },
          select: { public_id: true },
        })
      ).map(row => row.public_id),
    unparsed: async () =>
      (
        await DB_CLIENT.use.visitResultPhoto.findMany({
          where: { public_id: null },
          select: { asset_url: true },
        })
      ).map(row => row.asset_url),
  },
  stylistAvatar: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.stylistAccount.findMany({
          where: { avatar_public_id: { in: ids } },
          select: { avatar_public_id: true },
        })
      ).map(row => row.avatar_public_id),
    unparsed: async () =>
      (
        await DB_CLIENT.use.stylistAccount.findMany({
          where: { avatar_url: { not: null }, avatar_public_id: null },
          select: { avatar_url: true },
        })
      ).map(row => row.avatar_url),
  },
  salonLogo: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.stylistAccount.findMany({
          where: { salon_logo_public_id: { in: ids } },
          select: { salon_logo_public_id: true },
        })
      ).map(row => row.salon_logo_public_id),
    unparsed: async () =>
      (
        await DB_CLIENT.use.stylistAccount.findMany({
          where: { salon_logo_url: { not: null }, salon_logo_public_id: null },
          select: { salon_logo_url: true },
        })
      ).map(row => row.salon_logo_url),
  },
  userAvatar: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.user.findMany({
          where: { avatar_public_id: { in: ids } },
          select: { avatar_public_id: true },
        })
      ).map(row => row.avatar_public_id),
    unparsed: async () =>
      (
        await DB_CLIENT.use.user.findMany({
          where: { avatar_url: { not: null }, avatar_public_id: null },
          select: { avatar_url: true },
        })
      ).map(row => row.avatar_url),
  },
  userImage: {
    indexed: none,
    unparsed: async () =>
      (
        await DB_CLIENT.use.user.findMany({
          where: {
            image: { not: null },
            NOT: OAUTH_PROVIDER_IMAGE_PREFIXES.map(prefix => ({
              image: { startsWith: prefix },
            })),
          },
          select: { image: true },
        })
      ).map(row => row.image),
  },
  // `public_id` is NOT NULL on this table (add-upload refuses a URL without one): no PATH B.
  sessionUpload: {
    indexed: async ids =>
      (
        await DB_CLIENT.use.sessionContainerUpload.findMany({
          where: { public_id: { in: ids } },
          select: { public_id: true },
        })
      ).map(row => row.public_id),
    unparsed: none,
  },
};

/**
 * Which of these public_ids are still referenced by a row of the given sources?
 *
 * DECISION: TWO PATHS, BOTH REQUIRED, as in the write gate (cloudinary-asset.guard.ts). PATH A
 * reads the indexed id column for just the candidates. PATH B reads the rows whose id column is
 * NULL (an address the parser cannot decompose, or a row older than the column) and compares
 * them in code; without it such a row would stop protecting its file. Cost follows the number of
 * NULL rows, not table size: every cleanup used to read five whole tables. PATH A trusts that a
 * stored id equals the id derived from the stored address, so a change to
 * `extractPublicIdFromUrl` must be followed by `db:backfill:asset-public-id -- --recheck`.
 * One read at a time: a cleanup holds one pool connection and the others keep serving. A failed
 * read throws and both callers then delete nothing. Pinned by asset-references.reader.test.ts
 * and tests/postgres/asset-references.pg.test.ts.
 */
export const findReferencedPublicIds = async (
  publicIds: readonly string[],
  sources: readonly AssetReferenceSource[] = ALL_ASSET_REFERENCE_SOURCES
): Promise<Set<string>> => {
  const ids = [...new Set(publicIds)];
  const referenced = new Set<string>();
  if (ids.length === 0) {
    return referenced;
  }

  for (const source of sources) {
    for (let start = 0; start < ids.length; start += IN_CHUNK) {
      const held = await READERS[source].indexed(
        ids.slice(start, start + IN_CHUNK)
      );
      for (const id of held) {
        if (typeof id === 'string') {
          referenced.add(id);
        }
      }
    }
  }
  if (referenced.size === ids.length) {
    return referenced;
  }

  const wanted = new Set(ids);
  for (const source of sources) {
    for (const url of await READERS[source].unparsed()) {
      if (typeof url !== 'string') {
        continue;
      }
      const derived = extractPublicIdFromUrl(url);
      if (derived !== null) {
        if (wanted.has(derived)) {
          referenced.add(derived);
        }
        continue;
      }
      // An unrecognized row protects only the ids its normalized address actually names.
      for (const id of ids) {
        if (!referenced.has(id) && assetUrlReferencesPublicId(url, id)) {
          referenced.add(id);
        }
      }
    }
  }
  return referenced;
};
