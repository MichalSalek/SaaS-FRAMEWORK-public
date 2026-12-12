/**
 * POST session-container/add-upload and remove-upload through the real middleware (DB, auth, permission and
 * run-after-response mocked). Pins the HTTP contract: 201 / 200 with the detail envelope (client_uploads), the typed
 * failures (limit 409, invalid asset 400), the client-only access and body validation.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import addUpload from '../../pages/api/v1/session-container/add-upload/index';
import removeUpload from '../../pages/api/v1/session-container/remove-upload/index';
import { assetOwnershipStubs, mockApiHandler, mockDb } from '../mockApiHandler';
import { __setCurrentUser, __setPermission } from '../setup';
import {
  makeCurrentUserOutput,
  makeClientCurrentUser,
  makeStylistCurrentUser,
} from '../fixtures';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import {
  AccountStatusValue,
  SessionContainerLifecycleStateValue,
} from '@kernel/models/db_models.generated.dto';

const CLIENT_ACCOUNT_ID = 'cli_test_0000000000000001';
const SESSION_ID = 'sess_container_test_00000001';
const EVENTS = APP_EVENTS.INFO.SESSION_CONTAINER;
const URL_OK =
  'https://res.cloudinary.com/example-cloud-dev/image/upload/v1700000000/nailfolio/pin.jpg';

const sessionRow = {
  id: SESSION_ID,
  client_account_id: CLIENT_ACCOUNT_ID,
  stylist_account_id: null,
  lifecycle_state: SessionContainerLifecycleStateValue.DRAFT,
  name: null,
  stylist_note: null,
  client_note: null,
  shared_at: null,
  expires_at: null,
  closed_at: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
  client_account: { created_by_user_id: 'usr_test_0000000000000002' },
};

const uploadRow = (n: number) => ({
  id: `up_${n}`,
  session_id: SESSION_ID,
  uploaded_by_user_id: 'usr_test_0000000000000002',
  asset_url: URL_OK.replace('pin', `pin${n}`),
  public_id: `nailfolio/pin${n}`,
  width: null,
  height: null,
  position: n,
  created_at: new Date('2026-01-02T00:00:00.000Z'),
});

const installDb = (
  opts: { uploads?: ReturnType<typeof uploadRow>[]; foreignRow?: boolean } = {}
) => {
  const uploads = [...(opts.uploads ?? [])];
  const ownership = assetOwnershipStubs(
    opts.foreignRow ? { id: 'gr_foreign' } : null
  );
  mockDb({
    ...ownership,
    // The session row lock: `$queryRaw` is a top-level client method (see session-container-add-photo.test.ts).
    $queryRaw: (async () => [{ id: SESSION_ID }]) as unknown as Record<
      string,
      (...args: never[]) => unknown
    >,
    sessionContainer: {
      findUnique: async () => sessionRow,
      findUniqueOrThrow: async () => sessionRow,
      update: async () => sessionRow,
    },
    clientStylistPair: {
      findFirst: async () => null,
      findUnique: async () => null,
    },
    galleryRecord: { ...ownership.galleryRecord },
    sessionContainerUpload: {
      ...ownership.sessionContainerUpload,
      findFirst: async (args: { where: { id?: string; public_id?: string } }) =>
        uploads.find(
          row =>
            (args.where.id === undefined || row.id === args.where.id) &&
            (args.where.public_id === undefined ||
              row.public_id === args.where.public_id)
        ) ?? null,
      count: async () => uploads.length,
      findMany: async () => uploads,
      create: async (args: { data: Record<string, unknown> }) => {
        uploads.push({ ...uploadRow(uploads.length), ...args.data } as never);
        return uploads.at(-1);
      },
      delete: async (args: { where: { id: string } }) => {
        const index = uploads.findIndex(row => row.id === args.where.id);
        return index >= 0 ? uploads.splice(index, 1)[0] : null;
      },
    },
    sessionContainerPhoto: { findMany: async () => [], count: async () => 0 },
  });
  return uploads;
};

beforeEach(() => {
  vi.stubEnv('NODE_ENV_MANUAL', 'DEVELOPMENT');
  __setCurrentUser(
    makeCurrentUserOutput(
      makeClientCurrentUser({
        account: { client_account_id: CLIENT_ACCOUNT_ID },
      })
    )
  );
  __setPermission(true);
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/v1/session-container/add-upload (handler integration)', () => {
  it('stores the upload and answers 201 with the detail incl. client_uploads', async () => {
    const uploads = installDb();
    const { status, event, data } = await mockApiHandler<{
      session: { client_uploads: { asset_url: string; position: number }[] };
    }>(addUpload, {
      method: 'POST',
      body: {
        session_id: SESSION_ID,
        asset_url: URL_OK,
        width: 800,
        height: 600,
      },
    });
    expect(status).toBe(201);
    expect(event).toBe(EVENTS.SESSION_CONTAINER_UPLOAD_ADDED);
    expect(uploads).toHaveLength(1);
    expect(data.session.client_uploads).toEqual([
      expect.objectContaining({ asset_url: URL_OK, position: 0 }),
    ]);
  });

  it('answers 409 SESSION_CONTAINER_UPLOAD_LIMIT for the 4th upload', async () => {
    const uploads = installDb({
      uploads: [uploadRow(0), uploadRow(1), uploadRow(2)],
    });
    const { status, event } = await mockApiHandler(addUpload, {
      method: 'POST',
      body: { session_id: SESSION_ID, asset_url: URL_OK },
    });
    expect(status).toBe(409);
    expect(event).toBe(EVENTS.SESSION_CONTAINER_UPLOAD_LIMIT);
    expect(uploads).toHaveLength(3);
  });

  it('answers 400 SESSION_CONTAINER_UPLOAD_INVALID_ASSET when the file is held by another account', async () => {
    const uploads = installDb({ foreignRow: true });
    const { status, event } = await mockApiHandler(addUpload, {
      method: 'POST',
      body: { session_id: SESSION_ID, asset_url: URL_OK },
    });
    expect(status).toBe(400);
    expect(event).toBe(EVENTS.SESSION_CONTAINER_UPLOAD_INVALID_ASSET);
    expect(uploads).toHaveLength(0);
  });

  it('rejects a foreign-cloud URL at the contract (VALIDATION_FAILED, 400), before the operation', async () => {
    const uploads = installDb();
    const { status, event } = await mockApiHandler(addUpload, {
      method: 'POST',
      body: {
        session_id: SESSION_ID,
        asset_url: 'https://res.cloudinary.com/other/image/upload/v1/x.jpg',
      },
    });
    expect(status).toBe(400);
    expect(event).toBe('VALIDATION_FAILED');
    expect(uploads).toHaveLength(0);
  });

  it('is client-only: a stylist gets 403 WRONG_ACCOUNT_TYPE', async () => {
    installDb();
    __setCurrentUser(
      makeCurrentUserOutput(
        makeStylistCurrentUser({
          account: { account_status: AccountStatusValue.ACTIVE },
        })
      )
    );
    const { status, event, data } = await mockApiHandler<{ reason: string }>(
      addUpload,
      {
        method: 'POST',
        body: { session_id: SESSION_ID, asset_url: URL_OK },
      }
    );
    expect(status).toBe(403);
    expect(event).toBe(APP_EVENTS.INFO.USER.UNAUTHORIZED);
    expect(data.reason).toBe('WRONG_ACCOUNT_TYPE');
  });
});

describe('POST /api/v1/session-container/remove-upload (handler integration)', () => {
  it('removes the upload and answers 200 with the detail', async () => {
    const uploads = installDb({ uploads: [uploadRow(0), uploadRow(1)] });
    const { status, event, data } = await mockApiHandler<{
      session: { client_uploads: { id: string }[] };
    }>(removeUpload, {
      method: 'POST',
      body: { session_id: SESSION_ID, upload_id: 'up_0' },
    });
    expect(status).toBe(200);
    expect(event).toBe(EVENTS.SESSION_CONTAINER_UPLOAD_REMOVED);
    expect(uploads.map(row => row.id)).toEqual(['up_1']);
    expect(data.session.client_uploads.map(upload => upload.id)).toEqual([
      'up_1',
    ]);
  });

  it('a missing upload is still 200 (idempotent)', async () => {
    installDb();
    const { status } = await mockApiHandler(removeUpload, {
      method: 'POST',
      body: { session_id: SESSION_ID, upload_id: 'up_missing' },
    });
    expect(status).toBe(200);
  });

  it('is client-only: a stylist gets 403 WRONG_ACCOUNT_TYPE', async () => {
    installDb();
    __setCurrentUser(
      makeCurrentUserOutput(
        makeStylistCurrentUser({
          account: { account_status: AccountStatusValue.ACTIVE },
        })
      )
    );
    const { status, event, data } = await mockApiHandler<{ reason: string }>(
      removeUpload,
      {
        method: 'POST',
        body: { session_id: SESSION_ID, upload_id: 'up_0' },
      }
    );
    expect(status).toBe(403);
    expect(event).toBe(APP_EVENTS.INFO.USER.UNAUTHORIZED);
    expect(data.reason).toBe('WRONG_ACCOUNT_TYPE');
  });
});
