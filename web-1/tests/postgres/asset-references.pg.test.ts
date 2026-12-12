/**
 * Real PostgreSQL proof for the delete-side reference check (asset-references.reader.ts) and the
 * backfill of the id columns it reads. Requires a disposable loopback nf_ci or nf_avatar_* database.
 *
 * The reader replaced a read of five whole tables. The proof is an ORACLE: the old algorithm
 * (every stored address, decomposed in code) is kept here and must give the same verdict for every
 * table, spelling and id-column state, while no statement of the new reader reads a whole table.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import { createAuthDb, type AuthDb, type Counted } from './auth-db.fixture';
import {
  assetUrlReferencesPublicId,
  extractPublicIdFromUrl,
} from '@app/cloudinary/cloudinary-url.utils';

const holder = vi.hoisted(() => ({ client: null as PrismaClient | null }));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!holder.client) {
        throw new Error('Test DB unavailable');
      }
      return holder.client;
    },
  },
}));

import { findReferencedPublicIds } from '@domain/_shared/guards/asset-references.reader';
import { runAssetPublicIdBackfill } from '@app/cloudinary/asset-public-id.backfill';

const url = process.env.AVATAR_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (
    !['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) ||
    !/^\/nf_(ci|avatar_[a-z0-9_]+)$/.test(parsed.pathname)
  ) {
    throw new Error(
      'Asset reference proof requires a disposable loopback nf_ci or nf_avatar_* database'
    );
  }
}

const BASE = 'https://res.cloudinary.com/demo/image/upload';
/** One spelling per file `nailfolio/<name>`; the last one the parser cannot decompose. */
const SPELLINGS: Array<[string, (name: string) => string]> = [
  ['canonical', name => `${BASE}/v1700000000/nailfolio/${name}.jpg`],
  ['transformation', name => `${BASE}/w_500/v1700000000/nailfolio/${name}.jpg`],
  ['query string', name => `${BASE}/v1700000000/nailfolio/${name}.jpg?x=1`],
  ['double slash', name => `${BASE}/v1700000000/nailfolio//${name}.jpg`],
  ['dot segment', name => `${BASE}/v1700000000/nailfolio/./${name}.jpg`],
  ['opaque', name => `https://legacy.example/files/nailfolio/${name}/original`],
];
const KINDS = [
  'gallery',
  'visitPhoto',
  'stylistAvatar',
  'salonLogo',
  'userAvatar',
  'userImage',
] as const;
type Kind = (typeof KINDS)[number];

describe.skipIf(!url)('asset references on real Postgres', () => {
  let db: AuthDb;
  let counted: Counted;
  let seeder: PrismaClient;
  let visitId = '';
  let position = 0;
  let person = 0;
  const candidates: string[] = [];

  /** A fresh person (and stylist account) per avatar/logo/image row: those columns are one per row. */
  const newPerson = async (): Promise<{
    userId: string;
    accountId: string;
  }> => {
    person += 1;
    const key = `p${person}`;
    await db.seedUser(key, 'STYLIST');
    return { userId: db.idOf(key), accountId: `sa_${key}` };
  };

  const store = async (
    kind: Kind,
    assetUrl: string,
    filled: boolean
  ): Promise<void> => {
    const id = filled ? extractPublicIdFromUrl(assetUrl) : null;
    if (kind === 'gallery') {
      await seeder.galleryRecord.create({
        data: {
          created_by_account_id: 'sa_owner',
          asset_url: assetUrl,
          public_id: id,
          nail_length: 'MEDIUM',
        },
      });
      return;
    }
    if (kind === 'visitPhoto') {
      position += 1;
      await seeder.visitResultPhoto.create({
        data: {
          visit_record_id: visitId,
          stylist_account_id: 'sa_owner',
          asset_url: assetUrl,
          public_id: id,
          position,
        },
      });
      return;
    }
    const { userId, accountId } = await newPerson();
    if (kind === 'stylistAvatar') {
      await seeder.stylistAccount.update({
        where: { account_id: accountId },
        data: { avatar_url: assetUrl, avatar_public_id: id },
      });
    } else if (kind === 'salonLogo') {
      await seeder.stylistAccount.update({
        where: { account_id: accountId },
        data: { salon_logo_url: assetUrl, salon_logo_public_id: id },
      });
    } else if (kind === 'userAvatar') {
      await seeder.user.update({
        where: { id: userId },
        data: { avatar_url: assetUrl, avatar_public_id: id },
      });
    } else {
      await seeder.user.update({
        where: { id: userId },
        data: { image: assetUrl },
      });
    }
  };

  /** The algorithm the reader replaced: read every stored address, decide in code. */
  const oracle = async (ids: readonly string[]): Promise<Set<string>> => {
    const stored: Array<string | null> = [
      ...(await seeder.galleryRecord.findMany()).map(row => row.asset_url),
      ...(await seeder.visitResultPhoto.findMany()).map(row => row.asset_url),
      ...(await seeder.stylistAccount.findMany()).flatMap(row => [
        row.avatar_url,
        row.salon_logo_url,
      ]),
      ...(await seeder.user.findMany()).flatMap(row => [
        row.avatar_url,
        row.image,
      ]),
    ];
    const referenced = new Set<string>();
    for (const address of stored) {
      if (address === null) {
        continue;
      }
      const derived = extractPublicIdFromUrl(address);
      for (const id of ids) {
        if (
          derived === null
            ? assetUrlReferencesPublicId(address, id)
            : derived === id
        ) {
          referenced.add(id);
        }
      }
    }
    return referenced;
  };

  beforeAll(async () => {
    vi.stubEnv('DIRECT_DATABASE_URL', url ?? '');
    vi.stubEnv('SHADOW_DATABASE_URL', '');
    db = await createAuthDb(url ?? '');
    seeder = db.seeder;
    counted = db.makeClient();
    holder.client = counted.client;
    await db.seedUser('owner', 'STYLIST', 'STUDIO');
    await db.seedUser('guest', 'CLIENT');
    visitId = (
      await seeder.visitRecord.create({
        data: {
          client_user_id: db.idOf('guest'),
          stylist_account_id: 'sa_owner',
        },
      })
    ).id;

    // Every source x every spelling x id column filled or NULL, one file each.
    let file = 0;
    for (const kind of KINDS) {
      for (const [, spell] of SPELLINGS) {
        for (const filled of [true, false]) {
          file += 1;
          const name = `m${file}`;
          candidates.push(`nailfolio/${name}`);
          await store(kind, spell(name), filled);
        }
      }
    }
    candidates.push('nailfolio/free1', 'nailfolio/free2');
  }, 180000);

  afterAll(async () => {
    await db.drop();
  });

  it('gives the verdict of the whole-table read for every source, spelling and id state', async () => {
    const expected = await oracle(candidates);
    // The matrix is not vacuous: every seeded file is referenced, the two free ones are not.
    expect(expected.size).toBe(candidates.length - 2);
    expect(expected.has('nailfolio/free1')).toBe(false);

    const actual = await findReferencedPublicIds(candidates);
    expect([...actual].sort()).toEqual([...expected].sort());

    // One at a time too: the per-candidate verdict does not depend on the batch.
    for (const id of ['nailfolio/m1', 'nailfolio/m12', 'nailfolio/free2']) {
      expect((await findReferencedPublicIds([id])).has(id)).toBe(
        expected.has(id)
      );
    }
  });

  it('reads candidates by the indexed id and rows without one, never a whole table', async () => {
    const before = counted.count.n;
    await findReferencedPublicIds(['nailfolio/m1', 'nailfolio/free1']);
    const statements = counted.count.texts.slice(before);
    expect(statements.length).toBeGreaterThan(0);
    // By candidate id, by a missing id, or (User.image, no id column) minus the provider's host.
    for (const text of statements) {
      expect(text).toMatch(/\bWHERE\b/);
      expect(text).toMatch(/\bIN \(|IS NULL|NOT [^ ]+ LIKE/);
    }
    expect(statements).toHaveLength(12);
  });

  it("does not read the sign-in provider's own images", async () => {
    const { userId } = await newPerson();
    await seeder.user.update({
      where: { id: userId },
      data: { image: 'https://lh3.googleusercontent.com/a/nailfolio/google1' },
    });
    expect((await findReferencedPublicIds(['nailfolio/google1'])).size).toBe(0);
  });

  it('backfill fills rows without an id, recheck repairs an id that no longer matches', async () => {
    const dry = await runAssetPublicIdBackfill(seeder, {
      dryRun: true,
      recheck: false,
    });
    const total = (
      rows: typeof dry,
      key: 'filled' | 'corrected' | 'unparsed'
    ) => rows.reduce((sum, row) => sum + row.stats[key], 0);
    // Five id columns x five decomposable spellings were stored without an id. The opaque
    // spelling has none to derive, stored "filled" or not: two rows per column stay.
    expect(total(dry, 'filled')).toBe(25);
    expect(total(dry, 'unparsed')).toBe(10);
    expect(
      await seeder.galleryRecord.count({ where: { public_id: null } })
    ).toBe(7);

    const run = await runAssetPublicIdBackfill(seeder, {
      dryRun: false,
      recheck: false,
    });
    expect(total(run, 'filled')).toBe(25);
    expect(
      await seeder.galleryRecord.count({ where: { public_id: null } })
    ).toBe(2);
    // Same verdicts after the fill: the rows moved from the slow path to the index.
    expect([...(await findReferencedPublicIds(candidates))].sort()).toEqual(
      [...(await oracle(candidates))].sort()
    );

    // A stored id that no longer matches its address, and an id left behind without an address.
    const victim = await seeder.galleryRecord.findFirstOrThrow({
      where: { public_id: 'nailfolio/m1' },
    });
    await seeder.galleryRecord.update({
      where: { gallery_record_id: victim.gallery_record_id },
      data: { public_id: 'nailfolio/stale' },
    });
    const { userId } = await newPerson();
    await seeder.user.update({
      where: { id: userId },
      data: { avatar_url: null, avatar_public_id: 'nailfolio/orphan' },
    });
    const again = await runAssetPublicIdBackfill(seeder, {
      dryRun: false,
      recheck: false,
    });
    expect(total(again, 'filled') + total(again, 'corrected')).toBe(0);

    const recheck = await runAssetPublicIdBackfill(seeder, {
      dryRun: false,
      recheck: true,
    });
    expect(total(recheck, 'corrected')).toBe(2);
    expect(
      (
        await seeder.galleryRecord.findUniqueOrThrow({
          where: { gallery_record_id: victim.gallery_record_id },
        })
      ).public_id
    ).toBe('nailfolio/m1');
    expect(
      (await seeder.user.findUniqueOrThrow({ where: { id: userId } }))
        .avatar_public_id
    ).toBeNull();
    expect((await findReferencedPublicIds(['nailfolio/m1'])).size).toBe(1);
  });

  it('backfill leaves alone a row that changed between its read and its write', async () => {
    // The person changes her photo while the backfill holds the page it read: old address A
    // without an id was read, the row now holds address B with id B.
    const { userId } = await newPerson();
    const addressA = `${BASE}/v1700000000/nailfolio/raceA.jpg`;
    const addressB = `${BASE}/v1700000000/nailfolio/raceB.jpg`;
    await seeder.user.update({
      where: { id: userId },
      data: { avatar_url: addressA, avatar_public_id: null },
    });
    const racing = {
      galleryRecord: seeder.galleryRecord,
      visitResultPhoto: seeder.visitResultPhoto,
      stylistAccount: seeder.stylistAccount,
      user: new Proxy(seeder.user, {
        get: (target, prop) =>
          prop === 'findMany'
            ? async (args: Parameters<typeof target.findMany>[0]) => {
                const rows = await target.findMany(args);
                await target.update({
                  where: { id: userId },
                  data: {
                    avatar_url: addressB,
                    avatar_public_id: 'nailfolio/raceB',
                  },
                });
                return rows;
              }
            : Reflect.get(target, prop),
      }),
    } as unknown as Parameters<typeof runAssetPublicIdBackfill>[0];

    const run = await runAssetPublicIdBackfill(racing, {
      dryRun: false,
      recheck: false,
    });

    expect(run.reduce((sum, row) => sum + row.stats.skipped, 0)).toBe(1);
    expect(
      (await seeder.user.findUniqueOrThrow({ where: { id: userId } }))
        .avatar_public_id
    ).toBe('nailfolio/raceB');
    // The new file is still seen as referenced.
    expect((await findReferencedPublicIds(['nailfolio/raceB'])).size).toBe(1);
  });
});
