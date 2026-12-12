/**
 * Domain-unit tests for addUploadToSessionContainer_IO (the client's OWN photos in a session).
 * The DB is an in-memory stub (test-utils/session-container-upload.fixture.ts), so the limit, the idempotency and the
 * detail read run against real state. The row lock and the activity write are mocked: their SQL is covered where they
 * live; here we pin that the lock is taken FIRST and that the stylist's activity is written only for a real insert.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_CONTAINER_CONFIG } from '@kernel/domain/session-container/session-container.config';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(),
  writeActivity: vi.fn(async (_tx: unknown, _input: unknown) => undefined),
  ownership: vi.fn(async (_url: string, _principal: unknown) => 'OWN'),
}));
vi.mock('../session-activity.lock', () => ({
  lockSessionActivityContext: mocks.lock,
}));
vi.mock('../session-activity.write', () => ({
  writeSessionActivity: mocks.writeActivity,
}));
vi.mock('@domain/_shared/guards/cloudinary-asset.guard', () => ({
  findForeignAssetOwner: mocks.ownership,
}));

import { addUploadToSessionContainer_IO } from './session-container-add-upload.operation';
import {
  CLIENT_ACCOUNT_ID,
  CLIENT_USER_ID,
  PAST,
  SESSION_ID,
  cloudUrl,
  failureOf,
  installUploadDb,
  makeSessionRow,
  makeUploadRow,
} from '../../../test-utils/session-container-upload.fixture';

const LIMIT = SESSION_CONTAINER_CONFIG.SESSION_CONTAINER_MAX_CLIENT_UPLOADS;

const run = (
  overrides: Partial<Parameters<typeof addUploadToSessionContainer_IO>[0]> = {}
) =>
  addUploadToSessionContainer_IO({
    client_user_id: CLIENT_USER_ID,
    client_account_id: CLIENT_ACCOUNT_ID,
    session_id: SESSION_ID,
    asset_url: cloudUrl('new'),
    ...overrides,
  });

beforeEach(() => {
  vi.stubEnv('NODE_ENV_MANUAL', 'DEVELOPMENT');
  mocks.lock.mockImplementation(async () => ({
    session: makeSessionRow(),
    pairId: null,
    activePairId: null,
    activityAt: new Date(),
    userId: CLIENT_USER_ID,
  }));
  mocks.ownership.mockResolvedValue('OWN');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('addUploadToSessionContainer_IO — happy path and detail', () => {
  it('stores the upload at position 0, with the verified public_id and size, and returns it in the detail', async () => {
    const { create, uploads } = installUploadDb();

    const result = await run({ width: 800, height: 600 });

    expect(result.success).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0].data).toEqual({
      session_id: SESSION_ID,
      uploaded_by_user_id: CLIENT_USER_ID,
      asset_url: cloudUrl('new'),
      public_id: 'nailfolio/new',
      width: 800,
      height: 600,
      position: 0,
    });
    expect(uploads).toHaveLength(1);
    if (!result.success) {
      throw new Error('unreachable');
    }
    expect(result.data.client_uploads).toHaveLength(1);
    expect(result.data.client_uploads[0]).toMatchObject({
      asset_url: cloudUrl('new'),
      width: 800,
      height: 600,
      position: 0,
    });
    // Uploads are not gallery photos: the photo list and its count stay untouched.
    expect(result.data.photos).toEqual([]);
    expect(result.data.photoCount).toBe(0);
  });

  it('appends at max(position)+1 even when earlier removals left a gap', async () => {
    const { create } = installUploadDb({
      uploads: [makeUploadRow(0), makeUploadRow(4)],
    });
    await run();
    expect(create.mock.calls[0]?.[0].data.position).toBe(5);
  });

  it('takes the session row lock FIRST in the transaction, before it counts or writes', async () => {
    const { calls } = installUploadDb();
    mocks.lock.mockImplementation(async () => {
      calls.push('lock');
      return {
        session: makeSessionRow(),
        pairId: null,
        activePairId: null,
        activityAt: new Date(),
        userId: CLIENT_USER_ID,
      };
    });
    await run();
    expect(calls[0]).toBe('lock');
    expect(calls.indexOf('lock')).toBeLessThan(calls.indexOf('count'));
    expect(calls.indexOf('count')).toBeLessThan(calls.indexOf('create'));
  });

  it('writes the stylist-facing session activity (PHOTOS) for a real insert only', async () => {
    mocks.lock.mockImplementation(async () => ({
      session: makeSessionRow(),
      pairId: 'pair_1',
      activePairId: 'pair_1',
      activityAt: new Date('2026-02-01T00:00:00.000Z'),
      userId: CLIENT_USER_ID,
    }));
    installUploadDb({
      uploads: [
        makeUploadRow(0, {
          asset_url: cloudUrl('new'),
          public_id: 'nailfolio/new',
        }),
      ],
    });
    await run();
    expect(mocks.writeActivity).not.toHaveBeenCalled();

    installUploadDb();
    await run();
    expect(mocks.writeActivity).toHaveBeenCalledOnce();
    expect(mocks.writeActivity.mock.calls[0]?.[1]).toMatchObject({
      sessionId: SESSION_ID,
      pairId: 'pair_1',
      kind: 'SESSION_CHANGED',
      changeScope: 'PHOTOS',
    });
  });
});

describe('addUploadToSessionContainer_IO — limit', () => {
  it(`accepts up to ${LIMIT} uploads and rejects the next one with UPLOAD_LIMIT (nothing written)`, async () => {
    const { create, uploads } = installUploadDb();
    for (let i = 0; i < LIMIT; i++) {
      const ok = await run({ asset_url: cloudUrl(`file${i}`) });
      expect(ok.success).toBe(true);
    }
    expect(uploads).toHaveLength(LIMIT);

    const err = failureOf(
      await run({ asset_url: cloudUrl('overflow') }),
      'SESSION_CONTAINER_UPLOAD_LIMIT'
    );
    expect(err).toMatchObject({ currentCount: LIMIT, limit: LIMIT });
    expect(create).toHaveBeenCalledTimes(LIMIT);
    expect(uploads).toHaveLength(LIMIT);
  });

  it('the limit is 3', () => {
    expect(LIMIT).toBe(3);
  });

  it('re-adding a file the session already holds at the limit is still a success (idempotent)', async () => {
    const { create, uploads } = installUploadDb({
      uploads: [
        makeUploadRow(0),
        makeUploadRow(1),
        makeUploadRow(2, {
          asset_url: cloudUrl('again'),
          public_id: 'nailfolio/again',
        }),
      ],
    });
    const result = await run({ asset_url: cloudUrl('again') });
    expect(result.success).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(3);
  });
});

describe('addUploadToSessionContainer_IO — idempotency', () => {
  it('the same asset_url twice adds one row', async () => {
    const { create, uploads } = installUploadDb();
    expect((await run()).success).toBe(true);
    expect((await run()).success).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(uploads).toHaveLength(1);
  });

  it('a URL spelling variant of the same file (transformation prefix) is the same upload', async () => {
    const { create, uploads } = installUploadDb();
    await run();
    const variant = cloudUrl('new').replace('/upload/', '/upload/w_200/');
    expect((await run({ asset_url: variant })).success).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    expect(uploads).toHaveLength(1);
  });
});

describe('addUploadToSessionContainer_IO — session guards', () => {
  it('unknown session → NOT_FOUND', async () => {
    const { create } = installUploadDb({ session: null });
    failureOf(await run(), 'SESSION_CONTAINER_NOT_FOUND');
    expect(create).not.toHaveBeenCalled();
  });

  it("another client's session → NOT_AUTHORIZED, nothing written", async () => {
    const { create } = installUploadDb({
      session: makeSessionRow({
        client_account_id: 'cli_other_000000000000001',
      }),
    });
    failureOf(await run(), 'SESSION_CONTAINER_NOT_AUTHORIZED');
    expect(create).not.toHaveBeenCalled();
    expect(mocks.ownership).not.toHaveBeenCalled();
  });

  it.each([
    SessionContainerLifecycleStateValue.CLOSED,
    SessionContainerLifecycleStateValue.EXPIRED,
  ])(
    'a %s session → INVALID_STATE(ADD_UPLOAD), nothing written',
    async state => {
      const { create } = installUploadDb({
        session: makeSessionRow({ lifecycle_state: state }),
      });
      const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
      expect(err.attemptedAction).toBe('ADD_UPLOAD');
      expect(err.currentState).toBe(state);
      expect(create).not.toHaveBeenCalled();
    }
  );

  it('a SHARED session past its TTL that the sweep has not reached → INVALID_STATE(ADD_UPLOAD)', async () => {
    const { create } = installUploadDb({
      session: makeSessionRow({
        lifecycle_state: SessionContainerLifecycleStateValue.SHARED,
        expires_at: PAST,
      }),
    });
    const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
    expect(err.attemptedAction).toBe('ADD_UPLOAD');
    expect(create).not.toHaveBeenCalled();
  });

  it('closed inside the transaction window (fresh read) → INVALID_STATE with the FRESH state, nothing written', async () => {
    const { create } = installUploadDb({
      // 1 pre-flight read (open), then the in-TX re-read sees CLOSED.
      sessionReads: [
        makeSessionRow(),
        makeSessionRow({
          lifecycle_state: SessionContainerLifecycleStateValue.CLOSED,
        }),
      ],
    });
    const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
    expect(err.currentState).toBe(SessionContainerLifecycleStateValue.CLOSED);
    expect(create).not.toHaveBeenCalled();
  });

  it('the row lock finds no session → INVALID_STATE, nothing written', async () => {
    const { create } = installUploadDb();
    mocks.lock.mockResolvedValue(null);
    failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('addUploadToSessionContainer_IO — asset checks', () => {
  it('a URL from another cloud → INVALID_ASSET(FOREIGN_CLOUD), nothing written', async () => {
    const { create } = installUploadDb();
    const err = failureOf(
      await run({
        asset_url:
          'https://res.cloudinary.com/other-cloud/image/upload/v1/nailfolio/x.jpg',
      }),
      'SESSION_CONTAINER_UPLOAD_INVALID_ASSET'
    );
    expect(err.reason).toBe('FOREIGN_CLOUD');
    expect(create).not.toHaveBeenCalled();
  });

  it('a non-cloud URL → INVALID_ASSET(FOREIGN_CLOUD)', async () => {
    installUploadDb();
    const err = failureOf(
      await run({ asset_url: 'https://evil.example.com/x.jpg' }),
      'SESSION_CONTAINER_UPLOAD_INVALID_ASSET'
    );
    expect(err.reason).toBe('FOREIGN_CLOUD');
  });

  it('a cloud URL with no derivable public_id → INVALID_ASSET(UNRECOGNIZED_URL)', async () => {
    installUploadDb();
    const err = failureOf(
      await run({
        asset_url: 'https://res.cloudinary.com/example-cloud-dev/image/upload/',
      }),
      'SESSION_CONTAINER_UPLOAD_INVALID_ASSET'
    );
    expect(['FOREIGN_CLOUD', 'UNRECOGNIZED_URL']).toContain(err.reason);
  });

  it('any folder of our cloud is accepted: the folder is client-controlled and proves nothing', async () => {
    const { create } = installUploadDb();
    const result = await run({ asset_url: cloudUrl('pin', 'whatever-folder') });
    expect(result.success).toBe(true);
    expect(create.mock.calls[0]?.[0].data.public_id).toBe(
      'whatever-folder/pin'
    );
  });

  it('a file held by another account (ownership gate FOREIGN) → INVALID_ASSET(FOREIGN_OWNER), nothing written', async () => {
    const { create } = installUploadDb();
    mocks.ownership.mockResolvedValue('FOREIGN');
    const err = failureOf(
      await run(),
      'SESSION_CONTAINER_UPLOAD_INVALID_ASSET'
    );
    expect(err.reason).toBe('FOREIGN_OWNER');
    expect(mocks.ownership).toHaveBeenCalledWith(cloudUrl('new'), {
      userId: CLIENT_USER_ID,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('an address the gate cannot recognise → INVALID_ASSET(UNRECOGNIZED_URL)', async () => {
    installUploadDb();
    mocks.ownership.mockResolvedValue('UNRECOGNIZED_URL');
    const err = failureOf(
      await run(),
      'SESSION_CONTAINER_UPLOAD_INVALID_ASSET'
    );
    expect(err.reason).toBe('UNRECOGNIZED_URL');
  });

  it('a database error in the ownership gate → DATABASE_ERROR, nothing written', async () => {
    const { create } = installUploadDb();
    mocks.ownership.mockRejectedValue(new Error('db down'));
    failureOf(await run(), 'DATABASE_ERROR');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('addUploadToSessionContainer_IO — database errors', () => {
  it('an unexpected error inside the transaction → DATABASE_ERROR', async () => {
    installUploadDb({ createError: new Error('boom') });
    failureOf(await run(), 'DATABASE_ERROR');
  });

  it('a deadlock inside the transaction is retried, then succeeds', async () => {
    const { uploads } = installUploadDb();
    let first = true;
    mocks.lock.mockImplementation(async () => {
      if (first) {
        first = false;
        throw Object.assign(new Error('deadlock'), { code: '40P01' });
      }
      return {
        session: makeSessionRow(),
        pairId: null,
        activePairId: null,
        activityAt: new Date(),
        userId: CLIENT_USER_ID,
      };
    });
    const result = await run();
    expect(result.success).toBe(true);
    expect(uploads).toHaveLength(1);
  });
});
