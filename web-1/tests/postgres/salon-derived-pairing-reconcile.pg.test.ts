import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type { AuthDb } from './auth-db.fixture';
import { createSessionActivityDb } from './session-activity.fixture';

const holder = vi.hoisted(() => ({ client: null as PrismaClient | null }));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!holder.client) {
        throw new Error('No test DB');
      }
      return holder.client;
    },
  },
}));
import { reconcileSalonlessDerivedPairings_IO } from '@app/interceptors/salon-derived-pairing-reconcile.job';

const url = process.env.SESSION_ACTIVITY_TEST_DATABASE_URL;
describe.skipIf(!url)(
  'salon-derived pairing reconcile backstop on real PostgreSQL',
  () => {
    let db: AuthDb;
    beforeAll(async () => {
      db = await createSessionActivityDb(url ?? '');
      holder.client = db.seeder;
    }, 120_000);
    afterAll(async () => {
      holder.client = null;
      await db?.drop();
    });

    // One salon (STUDIO owner, one member) with a client who is connected directly to the owner and holds a
    // derived pair to the member.
    const seedSalon = async (key: string) => {
      await db.seedUser(`${key}_owner`, 'STYLIST', 'STUDIO');
      await db.seedUser(`${key}_member`, 'STYLIST');
      await db.seedUser(`${key}_client`, 'CLIENT');
      const salonAccountId = `sa_${key}_owner`;
      const memberAccountId = `sa_${key}_member`;
      const clientUserId = db.idOf(`${key}_client`);
      await db.seeder.staffMember.create({
        data: {
          stylist_account_id: salonAccountId,
          user_id: db.idOf(`${key}_member`),
          permissions: [],
          accepted_at: new Date(),
        },
      });
      const direct = await db.seeder.clientStylistPair.create({
        data: {
          client_user_id: clientUserId,
          stylist_account_id: salonAccountId,
          status: 'ACTIVE',
        },
      });
      const derived = await db.seeder.clientStylistPair.create({
        data: {
          client_user_id: clientUserId,
          stylist_account_id: memberAccountId,
          status: 'ACTIVE',
          salon_origin_account_id: salonAccountId,
        },
      });
      return { salonAccountId, directId: direct.id, derivedId: derived.id };
    };
    const statusOf = async (id: string) =>
      (
        await db.seeder.clientStylistPair.findUniqueOrThrow({
          where: { id },
          select: { status: true },
        })
      ).status;

    it('revokes derived pairs of an owner that left Studio, keeps direct and live-salon pairs, and is idempotent', async () => {
      const lost = await seedSalon('lost');
      const live = await seedSalon('live');

      // Everything is fine while both owners are on Studio: nothing to do.
      const untouched = await reconcileSalonlessDerivedPairings_IO();
      expect(untouched.reconciled).toBe(0);
      expect(await statusOf(lost.derivedId)).toBe('ACTIVE');

      // The plan change committed, but the post-commit effect was lost (the crash this job backstops).
      await db.seeder.stylistAccount.update({
        where: { account_id: lost.salonAccountId },
        data: { pricing_plan: 'FREE', subscription_status: 'CANCELED' },
      });

      const first = await reconcileSalonlessDerivedPairings_IO();
      expect(first).toMatchObject({ reconciled: 1, failed: 0, capped: false });
      expect(await statusOf(lost.derivedId)).toBe('REVOKED');
      expect(await statusOf(lost.directId)).toBe('ACTIVE');
      expect(await statusOf(live.derivedId)).toBe('ACTIVE');
      expect(await statusOf(live.directId)).toBe('ACTIVE');

      // Second run: the revoked row is no longer ACTIVE, so the owner drops out of the scan.
      const second = await reconcileSalonlessDerivedPairings_IO();
      expect(second).toMatchObject({ reconciled: 0, failed: 0 });
      expect(await statusOf(lost.derivedId)).toBe('REVOKED');
      expect(await statusOf(live.derivedId)).toBe('ACTIVE');
    });
  }
);
