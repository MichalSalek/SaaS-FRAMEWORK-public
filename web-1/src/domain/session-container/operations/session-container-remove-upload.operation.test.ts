/**
 * Domain-unit tests for removeUploadFromSessionContainer_IO: owner only, same lifecycle rule as remove-photo,
 * idempotent, and the cloud file is deleted AFTER the commit (best-effort).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(),
  writeActivity: vi.fn(async (_tx: unknown, _input: unknown) => undefined),
  cleanup: vi.fn((_url: string) => undefined),
}));
vi.mock('../session-activity.lock', () => ({
  lockSessionActivityContext: mocks.lock,
}));
vi.mock('../session-activity.write', () => ({
  writeSessionActivity: mocks.writeActivity,
}));
vi.mock('@domain/gallery/operations/gallery-cloudinary-cleanup', () => ({
  cleanupCloudinaryAsset: mocks.cleanup,
}));

import { removeUploadFromSessionContainer_IO } from './session-container-remove-upload.operation';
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

const run = (
  overrides: Partial<
    Parameters<typeof removeUploadFromSessionContainer_IO>[0]
  > = {}
) =>
  removeUploadFromSessionContainer_IO({
    client_user_id: CLIENT_USER_ID,
    client_account_id: CLIENT_ACCOUNT_ID,
    session_id: SESSION_ID,
    upload_id: 'up_1',
    ...overrides,
  });

const lockResult = (activePairId: string | null = null) => ({
  session: makeSessionRow(),
  pairId: activePairId,
  activePairId,
  activityAt: new Date('2026-02-01T00:00:00.000Z'),
  userId: CLIENT_USER_ID,
});

beforeEach(() => {
  mocks.lock.mockImplementation(async () => lockResult());
});
afterEach(() => vi.clearAllMocks());

describe('removeUploadFromSessionContainer_IO', () => {
  it('deletes the row, returns the detail without it, keeps the gap in positions and requests the cloud delete', async () => {
    const { uploads, remove } = installUploadDb({
      uploads: [makeUploadRow(0), makeUploadRow(1), makeUploadRow(2)],
    });

    const result = await run();

    expect(result.success).toBe(true);
    expect(remove).toHaveBeenCalledWith({ where: { id: 'up_1' } });
    expect(uploads.map(row => row.id)).toEqual(['up_0', 'up_2']);
    if (!result.success) {
      throw new Error('unreachable');
    }
    expect(result.data.client_uploads.map(upload => upload.id)).toEqual([
      'up_0',
      'up_2',
    ]);
    // No re-compaction: the remaining positions are unchanged.
    expect(result.data.client_uploads.map(upload => upload.position)).toEqual([
      0, 2,
    ]);
    expect(mocks.cleanup).toHaveBeenCalledOnce();
    expect(mocks.cleanup).toHaveBeenCalledWith(cloudUrl('u1'));
  });

  it('requests the cloud delete only AFTER the row is gone (post-commit)', async () => {
    const { calls } = installUploadDb({ uploads: [makeUploadRow(1)] });
    mocks.cleanup.mockImplementation(() => {
      calls.push('cleanup');
    });
    await run();
    expect(calls.indexOf('delete')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('delete')).toBeLessThan(calls.indexOf('cleanup'));
  });

  describe('READY → DRAFT demotion', () => {
    const readySession = () =>
      makeSessionRow({
        lifecycle_state: SessionContainerLifecycleStateValue.READY,
      });

    it('the last upload of a READY session with NO gallery photos demotes it to DRAFT', async () => {
      const { update } = installUploadDb({
        session: readySession(),
        uploads: [makeUploadRow(1)],
        photoCount: 0,
      });
      expect((await run()).success).toBe(true);
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0]?.[0]).toEqual({
        where: { id: SESSION_ID },
        data: { lifecycle_state: SessionContainerLifecycleStateValue.DRAFT },
      });
    });

    it('the last upload of a READY session that still holds a gallery photo stays READY', async () => {
      const { update } = installUploadDb({
        session: readySession(),
        uploads: [makeUploadRow(1)],
        photoCount: 1,
      });
      expect((await run()).success).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });

    it('a non-last upload keeps the session READY', async () => {
      const { update } = installUploadDb({
        session: readySession(),
        uploads: [makeUploadRow(0), makeUploadRow(1)],
        photoCount: 0,
      });
      expect((await run()).success).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      SessionContainerLifecycleStateValue.SHARED,
      SessionContainerLifecycleStateValue.ACTIVE,
    ])('the last upload of a %s session keeps its state', async state => {
      const { update } = installUploadDb({
        session: makeSessionRow({
          lifecycle_state: state,
          shared_at: new Date('2026-01-01T00:00:00.000Z'),
          expires_at: new Date(Date.now() + 60 * 60 * 1000),
        }),
        uploads: [makeUploadRow(1)],
        photoCount: 0,
      });
      expect((await run()).success).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });

    it('a missing upload never demotes (nothing was removed by this call)', async () => {
      const { update } = installUploadDb({
        session: readySession(),
        uploads: [],
      });
      expect((await run({ upload_id: 'up_missing' })).success).toBe(true);
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('a missing upload is a success: nothing deleted, no cloud call, no activity', async () => {
    const { remove } = installUploadDb({ uploads: [makeUploadRow(0)] });
    mocks.lock.mockImplementation(async () => lockResult('pair_1'));
    const result = await run({ upload_id: 'up_missing' });
    expect(result.success).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    expect(mocks.cleanup).not.toHaveBeenCalled();
    expect(mocks.writeActivity).not.toHaveBeenCalled();
  });

  it('removing the same upload twice: the second call is a no-op success', async () => {
    installUploadDb({ uploads: [makeUploadRow(1)] });
    expect((await run()).success).toBe(true);
    expect((await run()).success).toBe(true);
    expect(mocks.cleanup).toHaveBeenCalledOnce();
  });

  it('an upload id of ANOTHER session is not touched (scoped to this session)', async () => {
    const { uploads, remove } = installUploadDb({
      uploads: [makeUploadRow(1, { session_id: 'sess_other_0000000000001' })],
    });
    const result = await run();
    expect(result.success).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(1);
  });

  it('writes the stylist-facing session activity (PHOTOS) for a real removal', async () => {
    installUploadDb({ uploads: [makeUploadRow(1)] });
    mocks.lock.mockImplementation(async () => lockResult('pair_1'));
    await run();
    expect(mocks.writeActivity.mock.calls[0]?.[1]).toMatchObject({
      sessionId: SESSION_ID,
      pairId: 'pair_1',
      kind: 'SESSION_CHANGED',
      changeScope: 'PHOTOS',
    });
  });

  it('unknown session → NOT_FOUND', async () => {
    installUploadDb({ session: null });
    failureOf(await run(), 'SESSION_CONTAINER_NOT_FOUND');
  });

  it("owner only: another client's session → NOT_AUTHORIZED, nothing deleted", async () => {
    const { remove } = installUploadDb({
      session: makeSessionRow({
        client_account_id: 'cli_other_000000000000001',
      }),
      uploads: [makeUploadRow(1)],
    });
    failureOf(await run(), 'SESSION_CONTAINER_NOT_AUTHORIZED');
    expect(remove).not.toHaveBeenCalled();
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });

  it.each([
    SessionContainerLifecycleStateValue.CLOSED,
    SessionContainerLifecycleStateValue.EXPIRED,
  ])(
    'a %s session → INVALID_STATE(REMOVE_UPLOAD), nothing deleted',
    async state => {
      const { remove } = installUploadDb({
        session: makeSessionRow({ lifecycle_state: state }),
        uploads: [makeUploadRow(1)],
      });
      const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
      expect(err.attemptedAction).toBe('REMOVE_UPLOAD');
      expect(remove).not.toHaveBeenCalled();
      expect(mocks.cleanup).not.toHaveBeenCalled();
    }
  );

  it('a SHARED session past its TTL (unswept) → INVALID_STATE(REMOVE_UPLOAD)', async () => {
    installUploadDb({
      session: makeSessionRow({
        lifecycle_state: SessionContainerLifecycleStateValue.SHARED,
        expires_at: PAST,
      }),
      uploads: [makeUploadRow(1)],
    });
    const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
    expect(err.attemptedAction).toBe('REMOVE_UPLOAD');
  });

  it('closed inside the transaction window → INVALID_STATE with the fresh state, nothing deleted', async () => {
    const { remove } = installUploadDb({
      sessionReads: [
        makeSessionRow(),
        makeSessionRow({
          lifecycle_state: SessionContainerLifecycleStateValue.CLOSED,
        }),
      ],
      uploads: [makeUploadRow(1)],
    });
    const err = failureOf(await run(), 'SESSION_CONTAINER_INVALID_STATE');
    expect(err.currentState).toBe(SessionContainerLifecycleStateValue.CLOSED);
    expect(remove).not.toHaveBeenCalled();
  });

  it('a database error in the transaction → DATABASE_ERROR and no cloud call', async () => {
    installUploadDb({ uploads: [makeUploadRow(1)] });
    mocks.lock.mockRejectedValue(new Error('boom'));
    failureOf(await run(), 'DATABASE_ERROR');
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });
});
