/**
 * hydrateSessionActivityPreviews: the thumbnails of a session message. Gallery photos come first, the client's own
 * uploads fill the rest (an upload-only session must still show a preview), the preview never exceeds 4 thumbnails and
 * `remaining_count` covers photos and uploads together.
 */
import { describe, expect, it, vi } from 'vitest';
import { __setDb as mockDb } from '../../test-utils/setup';
import type { MessagingMessageDTO } from '@kernel/models/messaging/messaging.dto';
import { hydrateSessionActivityPreviews } from './session-activity.preview';

const message = (sessionId: string | null): MessagingMessageDTO =>
  ({ id: 'm1', session_id: sessionId }) as unknown as MessagingMessageDTO;

const photo = (name: string, hidden = false) => ({
  gallery_record: {
    asset_url: `https://cdn.test/${name}.jpg`,
    is_hidden: hidden,
    created_by_account_id: 'acc_stylist',
  },
});
const upload = (name: string) => ({
  asset_url: `https://cdn.test/${name}.jpg`,
});

const install = (row: {
  photos: ReturnType<typeof photo>[];
  uploads: ReturnType<typeof upload>[];
  photoTotal?: number;
  uploadTotal?: number;
}) => {
  const findMany = vi.fn(async (_args: unknown) => [
    {
      id: 'sess_1',
      stylist_account_id: 'acc_stylist',
      client_account: { created_by_user_id: 'usr_client' },
      _count: {
        photos: row.photoTotal ?? row.photos.length,
        uploads: row.uploadTotal ?? row.uploads.length,
      },
      photos: row.photos,
      uploads: row.uploads,
    },
  ]);
  mockDb({ sessionContainer: { findMany } });
  return findMany;
};

const viewer = { userId: 'usr_client', clientAccountId: 'cli_1' };

describe('hydrateSessionActivityPreviews — client uploads', () => {
  it('an upload-only session shows its uploads as thumbnails (no gallery photo needed)', async () => {
    install({ photos: [], uploads: [upload('u1'), upload('u2')] });
    const [out] = await hydrateSessionActivityPreviews(
      [message('sess_1')],
      viewer
    );
    expect(out?.session_preview).toEqual({
      thumbnails: ['https://cdn.test/u1.jpg', 'https://cdn.test/u2.jpg'],
      remaining_count: 0,
    });
  });

  it('gallery photos come first, uploads fill the remaining slots, capped at 4 with the rest counted', async () => {
    install({
      photos: [photo('p1'), photo('p2'), photo('p3')],
      uploads: [upload('u1'), upload('u2')],
    });
    const [out] = await hydrateSessionActivityPreviews(
      [message('sess_1')],
      viewer
    );
    expect(out?.session_preview).toEqual({
      thumbnails: [
        'https://cdn.test/p1.jpg',
        'https://cdn.test/p2.jpg',
        'https://cdn.test/p3.jpg',
        'https://cdn.test/u1.jpg',
      ],
      remaining_count: 1,
    });
  });

  it('a session without uploads behaves as before (photos only, remaining from the photo count)', async () => {
    install({
      photos: [photo('p1'), photo('p2'), photo('p3'), photo('p4')],
      uploads: [],
      photoTotal: 6,
    });
    const [out] = await hydrateSessionActivityPreviews(
      [message('sess_1')],
      viewer
    );
    expect(out?.session_preview?.thumbnails).toHaveLength(4);
    expect(out?.session_preview?.remaining_count).toBe(2);
  });

  it('a hidden gallery photo is still masked for the client; her uploads are not', async () => {
    install({ photos: [photo('p1', true)], uploads: [upload('u1')] });
    const [out] = await hydrateSessionActivityPreviews(
      [message('sess_1')],
      viewer
    );
    expect(out?.session_preview?.thumbnails).toEqual([
      'https://cdn.test/u1.jpg',
    ]);
  });

  it('a session with neither photos nor uploads gives an empty preview and never throws', async () => {
    install({ photos: [], uploads: [] });
    const [out] = await hydrateSessionActivityPreviews(
      [message('sess_1')],
      viewer
    );
    expect(out?.session_preview).toEqual({
      thumbnails: [],
      remaining_count: 0,
    });
  });

  it('reads the uploads ordered by position, at most 4, with the asset_url only', async () => {
    const findMany = install({ photos: [], uploads: [upload('u1')] });
    await hydrateSessionActivityPreviews([message('sess_1')], viewer);
    const arg = findMany.mock.calls[0]?.[0] as {
      select: { uploads: unknown; _count: unknown };
    };
    expect(arg.select.uploads).toEqual({
      orderBy: { position: 'asc' },
      take: 4,
      select: { asset_url: true },
    });
  });

  it('messages without a session id are returned untouched', async () => {
    const findMany = install({ photos: [], uploads: [] });
    const input = [message(null)];
    expect(await hydrateSessionActivityPreviews(input, viewer)).toBe(input);
    expect(findMany).not.toHaveBeenCalled();
  });
});
