import type { PrismaClient } from '../../prisma/js-client';
import { extractPublicIdFromUrl } from './cloudinary-url.utils';

/**
 * Fills (and with `recheck` re-derives) the indexed file-id columns from the stored addresses.
 *
 * WHY: the ownership gate and both delete-side reference checks read these columns by index;
 * a row with NULL stays on the slower in-code comparison and STILL protects its file, so the
 * count of unparseable rows is the size of that slow path. If it grows, suspect
 * `extractPublicIdFromUrl`; do not cut the NULL path from the readers.
 *
 * DECISION: `recheck` exists because the index path trusts "stored id == id derived from the
 * stored address". A parser change, or a write that set an address without its id, breaks that
 * silently: the file would look unreferenced and could be deleted. Recheck compares every row and
 * rewrites a stored id that no longer matches (to NULL when the address has none).
 * Pinned by tests/postgres/asset-references.pg.test.ts.
 */

export type BackfillStats = {
  scanned: number;
  filled: number;
  corrected: number;
  unparsed: number;
  /** Rows that changed between the read and the write; left as their writer set them. */
  skipped: number;
};

type Db = Pick<
  PrismaClient,
  'galleryRecord' | 'visitResultPhoto' | 'stylistAccount' | 'user'
>;

type Row = { key: string; url: string | null; stored: string | null };

interface Target {
  label: string;
  /** One page after `cursor`: rows without an id, or every row holding an address or an id. */
  page: (db: Db, cursor: string | null, recheck: boolean) => Promise<Row[]>;
  /** Writes the id only if the row still holds the address and id that were read. */
  write: (
    db: Db,
    row: Row,
    publicId: string | null
  ) => Promise<{ count: number }>;
}

// DECISION: every write is conditional on the address AND the id that were read. The id is
// derived from an address read a page earlier; an unconditional update racing a user who just
// changed her photo would store the OLD file's id next to the NEW address, and the delete-side
// reader, which trusts this column, would then let the new file be deleted while the row still
// points at it. A row that changed in between is skipped: its writer already set the right id.
// Pinned by tests/postgres/asset-references.pg.test.ts.

const BATCH = 500;

// DECISION: keyset in `where` (`key > cursor`), NOT `cursor` + `skip: 1`. Prisma turns `cursor`
// into `id >= value` and a filled row leaves the `IS NULL` set, so the next page already starts
// with the NEXT unparseable row, which `skip: 1` would eat: one row per page neither filled nor
// counted, understating the slow-path size this backfill reports.
const after = <K extends string>(key: K, cursor: string | null) =>
  (cursor === null ? {} : { [key]: { gt: cursor } }) as Partial<
    Record<K, { gt: string }>
  >;

export const ASSET_PUBLIC_ID_TARGETS: readonly Target[] = [
  {
    label: 'GalleryRecord',
    page: async (db, cursor, recheck) =>
      (
        await db.galleryRecord.findMany({
          where: {
            ...(recheck ? {} : { public_id: null }),
            ...after('gallery_record_id', cursor),
          },
          select: { gallery_record_id: true, asset_url: true, public_id: true },
          orderBy: { gallery_record_id: 'asc' },
          take: BATCH,
        })
      ).map(row => ({
        key: row.gallery_record_id,
        url: row.asset_url,
        stored: row.public_id,
      })),
    write: (db, row, publicId) =>
      db.galleryRecord.updateMany({
        where: {
          gallery_record_id: row.key,
          ...(row.url === null ? {} : { asset_url: row.url }),
          public_id: row.stored,
        },
        data: { public_id: publicId },
      }),
  },
  {
    label: 'VisitResultPhoto',
    page: async (db, cursor, recheck) =>
      (
        await db.visitResultPhoto.findMany({
          where: {
            ...(recheck ? {} : { public_id: null }),
            ...after('id', cursor),
          },
          select: { id: true, asset_url: true, public_id: true },
          orderBy: { id: 'asc' },
          take: BATCH,
        })
      ).map(row => ({
        key: row.id,
        url: row.asset_url,
        stored: row.public_id,
      })),
    write: (db, row, publicId) =>
      db.visitResultPhoto.updateMany({
        where: {
          id: row.key,
          ...(row.url === null ? {} : { asset_url: row.url }),
          public_id: row.stored,
        },
        data: { public_id: publicId },
      }),
  },
  {
    label: 'StylistAccount.avatar',
    page: async (db, cursor, recheck) =>
      (
        await db.stylistAccount.findMany({
          where: {
            ...(recheck
              ? {
                  OR: [
                    { avatar_url: { not: null } },
                    { avatar_public_id: { not: null } },
                  ],
                }
              : { avatar_url: { not: null }, avatar_public_id: null }),
            ...after('account_id', cursor),
          },
          select: {
            account_id: true,
            avatar_url: true,
            avatar_public_id: true,
          },
          orderBy: { account_id: 'asc' },
          take: BATCH,
        })
      ).map(row => ({
        key: row.account_id,
        url: row.avatar_url,
        stored: row.avatar_public_id,
      })),
    write: (db, row, publicId) =>
      db.stylistAccount.updateMany({
        where: {
          account_id: row.key,
          avatar_url: row.url,
          avatar_public_id: row.stored,
        },
        data: { avatar_public_id: publicId },
      }),
  },
  {
    label: 'StylistAccount.salon_logo',
    page: async (db, cursor, recheck) =>
      (
        await db.stylistAccount.findMany({
          where: {
            ...(recheck
              ? {
                  OR: [
                    { salon_logo_url: { not: null } },
                    { salon_logo_public_id: { not: null } },
                  ],
                }
              : { salon_logo_url: { not: null }, salon_logo_public_id: null }),
            ...after('account_id', cursor),
          },
          select: {
            account_id: true,
            salon_logo_url: true,
            salon_logo_public_id: true,
          },
          orderBy: { account_id: 'asc' },
          take: BATCH,
        })
      ).map(row => ({
        key: row.account_id,
        url: row.salon_logo_url,
        stored: row.salon_logo_public_id,
      })),
    write: (db, row, publicId) =>
      db.stylistAccount.updateMany({
        where: {
          account_id: row.key,
          salon_logo_url: row.url,
          salon_logo_public_id: row.stored,
        },
        data: { salon_logo_public_id: publicId },
      }),
  },
  {
    label: 'User.avatar',
    page: async (db, cursor, recheck) =>
      (
        await db.user.findMany({
          where: {
            ...(recheck
              ? {
                  OR: [
                    { avatar_url: { not: null } },
                    { avatar_public_id: { not: null } },
                  ],
                }
              : { avatar_url: { not: null }, avatar_public_id: null }),
            ...after('id', cursor),
          },
          select: { id: true, avatar_url: true, avatar_public_id: true },
          orderBy: { id: 'asc' },
          take: BATCH,
        })
      ).map(row => ({
        key: row.id,
        url: row.avatar_url,
        stored: row.avatar_public_id,
      })),
    write: (db, row, publicId) =>
      db.user.updateMany({
        where: {
          id: row.key,
          avatar_url: row.url,
          avatar_public_id: row.stored,
        },
        data: { avatar_public_id: publicId },
      }),
  },
];

const runTarget = async (
  db: Db,
  target: Target,
  options: { dryRun: boolean; recheck: boolean }
): Promise<BackfillStats> => {
  const stats: BackfillStats = {
    scanned: 0,
    filled: 0,
    corrected: 0,
    unparsed: 0,
    skipped: 0,
  };
  let cursor: string | null = null;
  for (;;) {
    const rows = await target.page(db, cursor, options.recheck);
    const last = rows[rows.length - 1];
    if (last === undefined) {
      break;
    }
    for (const row of rows) {
      stats.scanned += 1;
      const derived = row.url === null ? null : extractPublicIdFromUrl(row.url);
      if (derived === row.stored) {
        if (derived === null) {
          stats.unparsed += 1;
        }
        continue;
      }
      if (
        !options.dryRun &&
        (await target.write(db, row, derived)).count === 0
      ) {
        stats.skipped += 1;
        continue;
      }
      if (row.stored === null) {
        stats.filled += 1;
      } else {
        stats.corrected += 1;
      }
    }
    cursor = last.key;
  }
  return stats;
};

export const runAssetPublicIdBackfill = async (
  db: Db,
  options: { dryRun: boolean; recheck: boolean }
): Promise<Array<{ label: string; stats: BackfillStats }>> => {
  const results: Array<{ label: string; stats: BackfillStats }> = [];
  for (const target of ASSET_PUBLIC_ID_TARGETS) {
    results.push({
      label: target.label,
      stats: await runTarget(db, target, options),
    });
  }
  return results;
};
