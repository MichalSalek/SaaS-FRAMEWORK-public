/**
 * addVisitResultPhoto_IO: the same file added to the same visit twice returns the stored photo
 * (the DECISION at the twin lookup). Collaborators that have their own suites are stubbed.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import type * as VisitCommon from './visit-common.operations';

vi.mock('./visit-common.operations', async importOriginal => ({
  ...(await importOriginal<typeof VisitCommon>()),
  requireVisitAccess_IO: async () => ({
    success: true,
    data: { client_user_id: 'usr_client_00000000000001' },
  }),
}));
vi.mock('@domain/_shared/guards/cloudinary-asset.guard', () => ({
  findForeignAssetOwner: async () => 'OWN',
}));
vi.mock('@app/db/lock-rows', () => ({
  lockActivePair: async () => ({ id: 'pair_1' }),
  lockVisitRecord: async () => ({ id: 'visit_1' }),
}));
vi.mock('@domain/pairing/pair-access-current', () => ({
  clientPairAccessIsCurrent: async () => true,
}));
vi.mock('@domain/gallery/operations/gallery-cloudinary-cleanup', () => ({
  cleanupCloudinaryAssets: vi.fn(),
}));

import { addVisitResultPhoto_IO } from './visit-result-photo.operations';

const URL =
  'https://res.cloudinary.com/demo/image/upload/v1700000000/nailfolio/result1.jpg';
const OPAQUE_URL = 'https://res.cloudinary.com/demo/raw/nailfolio-result';

const photo = (id: string, position: number) => ({
  id,
  visit_record_id: 'visit_1',
  stylist_account_id: 'acc_stylist_0000000000001',
  asset_url: URL,
  public_id: 'nailfolio/result1',
  position,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
});

const scenario = (twin: ReturnType<typeof photo> | null) => {
  const lookups: Array<{ where: Record<string, unknown> }> = [];
  const create = vi.fn(async () => photo('photo_new', 3));
  mockDb({
    clientStylistPair: {
      findUnique: async () => ({ salon_origin_account_id: null }),
    },
    visitResultPhoto: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        lookups.push(args);
        return twin;
      },
      aggregate: async () => ({ _count: 3, _max: { position: 2 } }),
      create,
    },
  } as unknown as Parameters<typeof mockDb>[0]);
  return { create, lookups };
};

const add = (asset_url = URL) =>
  addVisitResultPhoto_IO({
    stylist_account_id: 'acc_stylist_0000000000001',
    stylist_pricing_plan: 'STUDIO',
    visit_id: 'visit_1',
    asset_url,
  });

describe('addVisitResultPhoto_IO — the same file sent twice', () => {
  it('returns the stored photo and adds no second copy', async () => {
    const { create, lookups } = scenario(photo('photo_first', 0));

    const result = await add();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.photo.id).toBe('photo_first');
      expect(result.data.duplicate).toBe(true);
    }
    expect(create).not.toHaveBeenCalled();
    // Within this visit, by the file id derived from the address.
    expect(lookups[0]?.where).toEqual({
      visit_record_id: 'visit_1',
      public_id: 'nailfolio/result1',
    });
  });

  it('adds a file the visit does not hold yet under the next position', async () => {
    const { create } = scenario(null);

    const result = await add();

    expect(result.success).toBe(true);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        visit_record_id: 'visit_1',
        public_id: 'nailfolio/result1',
        position: 3,
      }),
    });
  });

  it('compares the whole address when no file id can be derived from it', async () => {
    const { lookups } = scenario(null);

    await add(OPAQUE_URL);

    expect(lookups[0]?.where).toEqual({
      visit_record_id: 'visit_1',
      asset_url: OPAQUE_URL,
    });
  });
});
