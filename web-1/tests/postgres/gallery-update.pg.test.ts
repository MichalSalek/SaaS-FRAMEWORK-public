import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type { AuthDb } from './auth-db.fixture';
import {
  createSessionActivityDb,
  sessionActivityFixture,
} from './session-activity.fixture';

const state = vi.hoisted(() => ({
  client: null as PrismaClient | null,
  push: vi.fn(),
  flag: true,
}));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!state.client) {
        throw new Error('No test DB');
      }
      return state.client;
    },
  },
}));
vi.mock('@domain/notifications/push/push-dispatch.service', () => ({
  dispatchPushForNotification_IO: state.push,
}));
vi.mock('@domain/gallery/update/gallery-update.flag', () => ({
  isGalleryUpdateMessagingEnabled_IO: async () => state.flag,
}));
vi.mock('@app/runtime/run-after-response', () => ({
  runAfterResponse: () => undefined,
}));
import { attachGalleryRecordToUpdate_IO } from '@domain/gallery/update/gallery-update.attach';
import {
  fanOutGalleryUpdate_IO,
  processPendingGalleryFanouts_IO,
} from '@domain/gallery/update/gallery-update.fanout';
import { hydrateGalleryUpdatePreviews } from '@domain/gallery/update/gallery-update.preview';
import { processSessionActivityOutbox_IO } from '@domain/session-container/session-activity.outbox';
import type { MessagingMessageDTO } from '@kernel/models/messaging/messaging.dto';

const url = process.env.SESSION_ACTIVITY_TEST_DATABASE_URL;

describe.skipIf(!url)('gallery update cards on real PostgreSQL', () => {
  let db: AuthDb;
  let sequence = 0;
  beforeAll(async () => {
    db = await createSessionActivityDb(url ?? '');
    state.client = db.seeder;
  }, 120_000);
  afterAll(async () => {
    state.client = null;
    await db?.drop();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    state.flag = true;
    state.push.mockResolvedValue({ sent: 1, failed: 0 });
  });

  const photo = async (stylistAccountId: string, extra: object = {}) =>
    db.seeder.galleryRecord.create({
      data: {
        created_by_account_id: stylistAccountId,
        asset_url: `https://res.cloudinary.com/demo/image/upload/v1/gu_${++sequence}.jpg`,
        nail_length: 'MEDIUM',
        ...extra,
      },
    });

  const secondClient = async (stylistAccountId: string, extra: object = {}) => {
    const key = `gu_client_${++sequence}`;
    await db.seedUser(key, 'CLIENT');
    return db.seeder.clientStylistPair.create({
      data: {
        client_user_id: db.idOf(key),
        stylist_account_id: stylistAccountId,
        status: 'ACTIVE',
        ...extra,
      },
    });
  };

  const cards = (pairId: string) =>
    db.seeder.stylistClientMessage.findMany({
      where: { pair_id: pairId, kind: 'GALLERY_UPDATE' },
    });

  it('opens one card a day per conversation and the next photo only joins it', async () => {
    const a = await sessionActivityFixture(db);
    const other = await secondClient(a.stylistAccountId);
    const first = await photo(a.stylistAccountId);
    const opened = await attachGalleryRecordToUpdate_IO({
      galleryRecordId: first.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    expect(opened).toMatchObject({ attached: true, opened: true });
    if (!opened.attached) {
      throw new Error('not attached');
    }
    expect(await fanOutGalleryUpdate_IO(opened.galleryUpdateId)).toEqual({
      written: 2,
    });

    const second = await photo(a.stylistAccountId);
    const joined = await attachGalleryRecordToUpdate_IO({
      galleryRecordId: second.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    expect(joined).toMatchObject({
      attached: true,
      opened: false,
      galleryUpdateId: opened.galleryUpdateId,
    });
    // A replayed fan-out and the backstop write nothing twice.
    await db.seeder.galleryUpdate.update({
      where: { id: opened.galleryUpdateId },
      data: { fanout_completed_at: null, fanout_cursor: null },
    });
    expect(await fanOutGalleryUpdate_IO(opened.galleryUpdateId)).toEqual({
      written: 0,
    });
    expect(await processPendingGalleryFanouts_IO()).toBe(0);

    for (const pairId of [a.pairId, other.id]) {
      expect(await cards(pairId)).toHaveLength(1);
    }
    const bells = await db.seeder.notification.findMany({
      where: { user_id: a.clientUserId, activity_kind: 'GALLERY_UPDATE' },
    });
    expect(bells).toHaveLength(1);
    expect(bells[0]?.target_path).toBe(`/app/messages/${a.pairId}`);
    const outbox = await db.seeder.sessionActivityOutbox.findMany({
      where: { gallery_update_id: opened.galleryUpdateId },
    });
    expect(outbox.map(row => row.status).sort()).toEqual([
      'DELIVERED',
      'DELIVERED',
    ]);
    expect(state.push).toHaveBeenCalledTimes(2);
  });

  it('two fan-outs of one card started together write each card once', async () => {
    const a = await sessionActivityFixture(db);
    await secondClient(a.stylistAccountId);
    const first = await photo(a.stylistAccountId);
    const opened = await attachGalleryRecordToUpdate_IO({
      galleryRecordId: first.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    if (!opened.attached) {
      throw new Error('not attached');
    }
    const results = await Promise.allSettled([
      fanOutGalleryUpdate_IO(opened.galleryUpdateId),
      fanOutGalleryUpdate_IO(opened.galleryUpdateId),
    ]);
    expect(results.every(r => r.status === 'fulfilled')).toBe(true);
    const written = results.reduce(
      (sum, r) => sum + (r.status === 'fulfilled' ? r.value.written : 0),
      0
    );
    expect(written).toBe(2);
    expect(
      await db.seeder.stylistClientMessage.count({
        where: { gallery_update_id: opened.galleryUpdateId },
      })
    ).toBe(2);
  });

  it('a duplicate or an older photo announces nothing', async () => {
    const a = await sessionActivityFixture(db);
    const old = await photo(a.stylistAccountId, {
      created_at: new Date(Date.now() - 3 * 86_400_000),
    });
    expect(
      await attachGalleryRecordToUpdate_IO({
        galleryRecordId: old.gallery_record_id,
        stylistAccountId: a.stylistAccountId,
      })
    ).toEqual({ attached: false });
    const fresh = await photo(a.stylistAccountId);
    await attachGalleryRecordToUpdate_IO({
      galleryRecordId: fresh.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    expect(
      await attachGalleryRecordToUpdate_IO({
        galleryRecordId: fresh.gallery_record_id,
        stylistAccountId: a.stylistAccountId,
      })
    ).toEqual({ attached: false });
  });

  it('mutes a hidden conversation, skips a disconnected one and does nothing while the flag is off', async () => {
    const a = await sessionActivityFixture(db);
    await db.seeder.clientStylistPair.update({
      where: { id: a.pairId },
      data: { client_hidden_at: new Date() },
    });
    const revoked = await secondClient(a.stylistAccountId, {
      status: 'REVOKED',
    });
    const first = await photo(a.stylistAccountId);
    const opened = await attachGalleryRecordToUpdate_IO({
      galleryRecordId: first.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    if (!opened.attached) {
      throw new Error('not attached');
    }
    state.flag = false;
    expect(await fanOutGalleryUpdate_IO(opened.galleryUpdateId)).toEqual({
      written: 0,
    });
    state.flag = true;
    expect(await fanOutGalleryUpdate_IO(opened.galleryUpdateId)).toEqual({
      written: 1,
    });
    expect(await cards(a.pairId)).toHaveLength(1);
    expect(await cards(revoked.id)).toHaveLength(0);
    expect(
      await db.seeder.notification.count({
        where: { user_id: a.clientUserId, activity_kind: 'GALLERY_UPDATE' },
      })
    ).toBe(0);
    const row = await db.seeder.sessionActivityOutbox.findFirstOrThrow({
      where: { gallery_update_id: opened.galleryUpdateId },
    });
    expect(row.status).toBe('SUPPRESSED');
    expect(state.push).not.toHaveBeenCalled();
  });

  it('holds queued gallery pushes while the flag is off (kill switch)', async () => {
    const a = await sessionActivityFixture(db);
    const first = await photo(a.stylistAccountId);
    const opened = await attachGalleryRecordToUpdate_IO({
      galleryRecordId: first.gallery_record_id,
      stylistAccountId: a.stylistAccountId,
    });
    if (!opened.attached) {
      throw new Error('not attached');
    }
    await fanOutGalleryUpdate_IO(opened.galleryUpdateId);
    const where = { gallery_update_id: opened.galleryUpdateId };
    await db.seeder.sessionActivityOutbox.updateMany({
      where,
      data: { status: 'PENDING', next_attempt_at: new Date(0) },
    });
    state.push.mockClear();
    state.flag = false;
    await processSessionActivityOutbox_IO();
    expect(
      (await db.seeder.sessionActivityOutbox.findFirstOrThrow({ where })).status
    ).toBe('PENDING');
    expect(state.push).not.toHaveBeenCalled();
    state.flag = true;
    await processSessionActivityOutbox_IO();
    expect(
      (await db.seeder.sessionActivityOutbox.findFirstOrThrow({ where })).status
    ).toBe('DELIVERED');
    expect(state.push).toHaveBeenCalledTimes(1);
  });

  it('shows the owner every photo and a client only what she may open now', async () => {
    const a = await sessionActivityFixture(db);
    const visible = await photo(a.stylistAccountId);
    const hidden = await photo(a.stylistAccountId);
    const pinned = await photo(a.stylistAccountId, { is_pinned: true });
    let updateId = '';
    for (const record of [visible, hidden, pinned]) {
      const result = await attachGalleryRecordToUpdate_IO({
        galleryRecordId: record.gallery_record_id,
        stylistAccountId: a.stylistAccountId,
      });
      if (result.attached) {
        updateId = result.galleryUpdateId;
      }
    }
    await db.seeder.galleryRecord.update({
      where: { gallery_record_id: hidden.gallery_record_id },
      data: { is_hidden: true },
    });
    const message = {
      id: 'm1',
      sender_type: 'STYLIST',
      content: 'x',
      created_at: new Date().toISOString(),
      kind: 'GALLERY_UPDATE',
      gallery_update_id: updateId,
    } as MessagingMessageDTO;
    const [owner] = await hydrateGalleryUpdatePreviews([message], {
      stylistAccountId: a.stylistAccountId,
      pairActive: true,
    });
    expect(owner?.gallery_preview?.total_count).toBe(3);
    const [client] = await hydrateGalleryUpdatePreviews([message], {
      pairActive: true,
    });
    expect(client?.gallery_preview?.photos.map(p => p.id).sort()).toEqual(
      [visible.gallery_record_id, pinned.gallery_record_id].sort()
    );
    const [former] = await hydrateGalleryUpdatePreviews([message], {
      pairActive: false,
    });
    expect(former?.gallery_preview?.photos.map(p => p.id)).toEqual([
      pinned.gallery_record_id,
    ]);
    await db.seeder.galleryRecord.update({
      where: { gallery_record_id: pinned.gallery_record_id },
      data: { is_pinned: false },
    });
    const [none] = await hydrateGalleryUpdatePreviews([message], {
      pairActive: false,
    });
    expect(none?.gallery_preview).toBeNull();
  });
});
