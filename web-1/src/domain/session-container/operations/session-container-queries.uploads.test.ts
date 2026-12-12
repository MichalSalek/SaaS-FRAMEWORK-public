/**
 * loadSessionDetail_IO — the client's own uploads (client_uploads) for both readers, ordered by position and kept
 * apart from the stylist's gallery photos and photoCount. Sibling of session-container-queries.detail.test.ts
 * (split out for ESLint max-lines).
 */

import { describe, it, expect, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { loadSessionDetail_IO } from './session-container-queries.operations';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

const SESSION_ID = 'sess_test_000000000000001';

const makeRow = () => ({
  id: SESSION_ID,
  client_account_id: 'cli_test_0000000000000001',
  stylist_account_id: 'acc_stylist_0000000000001',
  name: null,
  lifecycle_state: SessionContainerLifecycleStateValue.SHARED,
  stylist_note: null,
  client_note: null,
  shared_at: new Date('2026-01-01T00:00:00.000Z'),
  expires_at: new Date(Date.now() + 60 * 60 * 1000),
  closed_at: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
});

describe('loadSessionDetail_IO — client_uploads', () => {
  it.each(['client', 'stylist'] as const)(
    "client_uploads: the %s reader gets the client's own uploads ordered by position, outside photos and photoCount",
    async viewer => {
      const upload = (id: string, position: number) => ({
        id,
        session_id: SESSION_ID,
        uploaded_by_user_id: 'usr_client',
        asset_url: `https://res.cloudinary.com/c/image/upload/v1/${id}.jpg`,
        public_id: id,
        width: position === 0 ? 640 : null,
        height: position === 0 ? 480 : null,
        position,
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      });
      const findMany = vi.fn(async (_args: unknown) => [
        upload('up_a', 0),
        upload('up_b', 2),
      ]);
      mockDb({
        sessionContainer: { findUnique: async () => makeRow() },
        sessionContainerUpload: { findMany },
        sessionContainerPhoto: {
          findMany: async () => [],
          count: async () => 0,
        },
        galleryRecord: { findMany: async () => [] },
      });

      const result = await loadSessionDetail_IO(SESSION_ID, viewer);

      expect(result.success).toBe(true);
      if (!result.success) {
        return;
      }
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { session_id: SESSION_ID },
          orderBy: [{ position: 'asc' }, { created_at: 'asc' }],
        })
      );
      expect(result.data.client_uploads).toEqual([
        {
          id: 'up_a',
          asset_url: 'https://res.cloudinary.com/c/image/upload/v1/up_a.jpg',
          width: 640,
          height: 480,
          position: 0,
          created_at: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'up_b',
          asset_url: 'https://res.cloudinary.com/c/image/upload/v1/up_b.jpg',
          width: null,
          height: null,
          position: 2,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ]);
      expect(result.data.photos).toEqual([]);
      expect(result.data.photoCount).toBe(0);
      expect(result.data.uploadCount).toBe(result.data.client_uploads.length);
      // The upload row's internals never reach the wire.
      expect(JSON.stringify(result.data.client_uploads)).not.toContain(
        'uploaded_by_user_id'
      );
      expect(JSON.stringify(result.data.client_uploads)).not.toContain(
        'public_id'
      );
    }
  );
});
