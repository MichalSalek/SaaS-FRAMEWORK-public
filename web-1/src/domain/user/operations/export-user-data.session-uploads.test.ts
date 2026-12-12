// GDPR export of a client's own session photos (SessionContainerUpload): her authored data, so it is exported.
import { describe, expect, it, vi } from 'vitest';
import { __setDb as mockDb } from '../../../test-utils/setup';
import { exportClientData } from './export-user-data.collectors';

vi.mock(
  import('@domain/pairing/salon-access.resolver'),
  async importOriginal => ({
    ...(await importOriginal()),
    resolveSalonAccess_IO: vi.fn(async () => null),
  })
);

describe('exportClientData session_uploads', () => {
  it('exports asset_url, created_at and session id of her own uploads, scoped to her client account', async () => {
    const findMany = vi.fn(async (_args: unknown) => [
      {
        session_id: 'sess_a',
        asset_url: 'https://res.cloudinary.com/c/image/upload/v1/a.jpg',
        created_at: new Date('2026-11-02T10:00:00Z'),
        // Fields outside the select must never reach the export even if a row carries them.
        uploaded_by_user_id: 'usr_client',
        public_id: 'a',
      },
    ]);
    mockDb({
      clientAccount: { findUnique: async () => null },
      favoriteStylist: { findMany: async () => [] },
      favoriteGalleryRecord: { findMany: async () => [] },
      clientStylistPair: { findMany: async () => [] },
      stylistAccount: { findMany: async () => [] },
      sessionContainer: { findMany: async () => [] },
      sessionContainerUpload: { findMany },
      appointment: { findMany: async () => [] },
    });

    const data = await exportClientData('usr_client');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          session: { client_account: { created_by_user_id: 'usr_client' } },
        },
        select: { session_id: true, asset_url: true, created_at: true },
        take: 5000,
      })
    );
    expect(data.session_uploads).toEqual([
      {
        session_id: 'sess_a',
        asset_url: 'https://res.cloudinary.com/c/image/upload/v1/a.jpg',
        created_at: '2026-11-02T10:00:00.000Z',
      },
    ]);
  });

  it('is an empty list when she has none', async () => {
    mockDb({
      clientAccount: { findUnique: async () => null },
      favoriteStylist: { findMany: async () => [] },
      favoriteGalleryRecord: { findMany: async () => [] },
      clientStylistPair: { findMany: async () => [] },
      stylistAccount: { findMany: async () => [] },
      sessionContainer: { findMany: async () => [] },
      sessionContainerUpload: { findMany: async () => [] },
      appointment: { findMany: async () => [] },
    });
    expect((await exportClientData('usr_client')).session_uploads).toEqual([]);
  });
});
