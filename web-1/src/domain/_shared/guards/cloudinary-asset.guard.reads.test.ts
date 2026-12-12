/**
 * Ownership gate: the ORDER and the NUMBER of reads in flight (the DECISION at
 * GATE_READ_CONCURRENCY). What the reads decide is pinned by cloudinary-asset.guard.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = { active: 0, peak: 0, hit: null as string | null };
  const read = <T>(model: string, miss: T) =>
    vi.fn(async (): Promise<T | { id: string }> => {
      state.active += 1;
      state.peak = Math.max(state.peak, state.active);
      await new Promise<void>(resolve => {
        setTimeout(resolve, 2);
      });
      state.active -= 1;
      return state.hit === model ? { id: 'held' } : miss;
    });
  const model = (name: string) => ({
    findFirst: read(name, null),
    findMany: vi.fn(async () => {
      state.active += 1;
      state.peak = Math.max(state.peak, state.active);
      await new Promise<void>(resolve => {
        setTimeout(resolve, 2);
      });
      state.active -= 1;
      return [];
    }),
  });
  const db = {
    galleryRecord: model('galleryRecord'),
    visitResultPhoto: model('visitResultPhoto'),
    user: model('user'),
    sessionContainerUpload: model('sessionContainerUpload'),
    stylistAccount: {
      ...model('stylistAccount'),
      findUnique: vi.fn(async () => ({
        created_by_user_id: 'user_me',
        account_id: 'acc_me',
      })),
    },
  };
  return { state, db };
});

vi.mock('@app/db/db.client', () => ({ DB_CLIENT: { use: h.db } }));

import { findForeignAssetOwner } from './cloudinary-asset.guard';

const URL =
  'https://res.cloudinary.com/demo/image/upload/v1700000000/nailfolio/X.jpg';
const models = [
  h.db.galleryRecord,
  h.db.visitResultPhoto,
  h.db.user,
  h.db.stylistAccount,
  h.db.sessionContainerUpload,
];
const calls = (method: 'findFirst' | 'findMany'): number =>
  models.reduce((sum, model) => sum + model[method].mock.calls.length, 0);

describe('findForeignAssetOwner — reads in flight', () => {
  beforeEach(() => {
    h.state.active = 0;
    h.state.peak = 0;
    h.state.hit = null;
    for (const model of models) {
      model.findFirst.mockClear();
      model.findMany.mockClear();
    }
  });

  it('keeps at most three reads in flight and drops none of the eleven', async () => {
    await expect(findForeignAssetOwner(URL, 'acc_me')).resolves.toBe('OWN');
    expect(h.state.peak).toBe(3);
    // Six index reads, then five reads of rows without an id.
    expect(calls('findFirst')).toBe(6);
    expect(calls('findMany')).toBe(5);
  });

  it('an index hit answers at once, without reading the rows without an id', async () => {
    h.state.hit = 'visitResultPhoto';
    await expect(findForeignAssetOwner(URL, 'acc_me')).resolves.toBe('FOREIGN');
    expect(calls('findMany')).toBe(0);
  });
});
