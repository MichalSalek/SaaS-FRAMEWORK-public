/**
 * addUploadToSessionContainer_IO — DRAFT -> READY promotion (split out of the main add-upload test for ESLint
 * max-lines). Same in-memory DB and mocks as session-container-add-upload.operation.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

const mocks = vi.hoisted(() => ({
  lock: vi.fn(),
  ownership: vi.fn(async (_url: string, _principal: unknown) => 'OWN'),
}));
vi.mock('../session-activity.lock', () => ({
  lockSessionActivityContext: mocks.lock,
}));
vi.mock('../session-activity.write', () => ({
  writeSessionActivity: vi.fn(async () => undefined),
}));
vi.mock('@domain/_shared/guards/cloudinary-asset.guard', () => ({
  findForeignAssetOwner: mocks.ownership,
}));

import { addUploadToSessionContainer_IO } from './session-container-add-upload.operation';
import {
  CLIENT_ACCOUNT_ID,
  CLIENT_USER_ID,
  SESSION_ID,
  cloudUrl,
  failureOf,
  installUploadDb,
  makeSessionRow,
  makeUploadRow,
} from '../../../test-utils/session-container-upload.fixture';

const run = () =>
  addUploadToSessionContainer_IO({
    client_user_id: CLIENT_USER_ID,
    client_account_id: CLIENT_ACCOUNT_ID,
    session_id: SESSION_ID,
    asset_url: cloudUrl('new'),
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
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('addUploadToSessionContainer_IO — DRAFT → READY promotion', () => {
  it('the first upload promotes a DRAFT session to READY and does NOT lock in a stylist', async () => {
    const { update } = installUploadDb();
    expect((await run()).success).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    // Only the state: an upload has no gallery owner, so stylist_account_id is never written.
    expect(update.mock.calls[0]?.[0]).toEqual({
      where: { id: SESSION_ID },
      data: { lifecycle_state: SessionContainerLifecycleStateValue.READY },
    });
  });

  it('a session that already has a stylist keeps her: still only the state is written', async () => {
    const { update } = installUploadDb({
      session: makeSessionRow({
        stylist_account_id: 'acc_stylist_0000000000001',
      }),
    });
    await run();
    expect(update.mock.calls[0]?.[0]).toEqual({
      where: { id: SESSION_ID },
      data: { lifecycle_state: SessionContainerLifecycleStateValue.READY },
    });
  });

  it.each([
    SessionContainerLifecycleStateValue.READY,
    SessionContainerLifecycleStateValue.SHARED,
    SessionContainerLifecycleStateValue.ACTIVE,
  ])('a %s session keeps its state (no write)', async state => {
    const { update } = installUploadDb({
      session: makeSessionRow({
        lifecycle_state: state,
        shared_at: new Date('2026-01-01T00:00:00.000Z'),
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
      }),
    });
    expect((await run()).success).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it('a rejected add (limit, idempotent repeat) never touches the state', async () => {
    const { update } = installUploadDb({
      uploads: [makeUploadRow(0), makeUploadRow(1), makeUploadRow(2)],
    });
    failureOf(await run(), 'SESSION_CONTAINER_UPLOAD_LIMIT');
    expect(update).not.toHaveBeenCalled();
  });
});
