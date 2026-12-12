import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../test-utils/mockApiHandler';
import { getSalonGallery_IO } from './salon-gallery.operations';

const owner = {
  account_id: 'salon',
  created_by_user_id: 'owner',
  pricing_plan: 'STUDIO' as const,
  subscription_status: 'ACTIVE' as const,
  payment_status: 'PAID' as const,
  account_status: 'ACTIVE' as const,
  account_expiration_date: null,
  salon_profile_name: 'Salon',
  display_name: 'Owner',
  avatar_url: null,
  vanity_url: null,
  created_by_user: { image: null, avatar_url: null },
};

describe('gallery author access across a growing team', () => {
  it.each([3, 20])(
    'uses a bounded query count and preserves the revoked authors public works (%i members)',
    async count => {
      const ids = Array.from({ length: count }, (_, n) => `member-${n}`);
      const members = ids.map(account_id => ({
        account_id,
        display_name: account_id,
        business_name: null,
        avatar_url: null,
        vanity_url: null,
        created_by_user: { image: null, avatar_url: null },
      }));
      const salon = {
        ...owner,
        staff_members: ids.map(id => ({
          user: {
            stylist_account: { account_id: id, account_status: 'ACTIVE' },
          },
        })),
      };
      const findManyAccounts = vi.fn(async (args: { take?: number }) =>
        args.take === 101 ? [salon] : members
      );
      const findManyPairs = vi.fn(
        async (args: { where: { status: string } }) =>
          args.where.status === 'ACTIVE'
            ? [{ stylist_account_id: 'salon' }]
            : [{ stylist_account_id: 'member-0' }]
      );
      const gallery = vi.fn(async (_args: unknown) => []);
      mockDb({
        stylistAccount: {
          findFirst: vi.fn(async () => owner),
          findMany: findManyAccounts,
        },
        staffMember: { findFirst: vi.fn(async () => null) },
        clientStylistPair: { findMany: findManyPairs },
        galleryRecord: { findMany: gallery },
      });
      const result = await getSalonGallery_IO({
        props: { salon_account_id: 'salon', take: 2 },
        viewerUserId: 'client',
      });
      expect(result.success).toBe(true);
      expect(findManyAccounts).toHaveBeenCalledTimes(2);
      expect(findManyPairs).toHaveBeenCalledTimes(2);
      expect(gallery).toHaveBeenCalledTimes(2);
      for (const [call] of gallery.mock.calls) {
        expect(call).toMatchObject({
          where: {
            OR: [
              { is_pinned: true },
              { salon_showcase_works: { some: { salon_account_id: 'salon' } } },
              { created_by_account_id: { in: ['salon', ...ids.slice(1)] } },
            ],
          },
          take: expect.any(Number),
        });
      }
    }
  );
});
