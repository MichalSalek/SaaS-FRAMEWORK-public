/**
 * A repeated request that wrote nothing answers the same 201 without a second audit entry:
 * the audit log says "added" / "created" once per stored row.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import addPhoto from '../../pages/api/v1/visit/result-photo/add/index';
import createSession from '../../pages/api/v1/session-container/create/index';
import { mockApiHandler } from '../mockApiHandler';
import { __setCurrentUser, __setPermission } from '../setup';
import {
  makeClientCurrentUser,
  makeCurrentUserOutput,
  makeStylistCurrentUser,
} from '../fixtures';

const spies = vi.hoisted(() => ({
  addPhoto: vi.fn(),
  createSession: vi.fn(),
  audit: vi.fn(async () => undefined),
}));

// Run the after-response tasks inline so the audit write is observable.
vi.mock('@app/runtime/run-after-response', () => ({
  runAfterResponse: (task: () => Promise<unknown>): void => {
    void task();
  },
  drainAfterResponseTasks: async (): Promise<void> => {},
}));
vi.mock('@app/event-log/event-log-io.wrapper', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  recordAuditEvent_IO: spies.audit,
}));
vi.mock('@domain/visit/operations/visit-result-photo.operations', () => ({
  addVisitResultPhoto_IO: spies.addPhoto,
  removeVisitResultPhoto_IO: vi.fn(),
}));
vi.mock(
  '@domain/session-container/operations/session-container.operations',
  () => ({ createSessionContainer_IO: spies.createSession })
);

const PHOTO = {
  id: 'photo_1',
  visitRecordId: 'visit_1',
  assetUrl:
    'https://res.cloudinary.com/example-cloud-dev/image/upload/v1/sample.jpg',
  position: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const SESSION = {
  id: 'ses_1',
  clientAccountId: 'acc_client',
  clientName: null,
  clientUserId: null,
  stylistAccountId: null,
  name: null,
  lifecycleState: 'DRAFT',
  stylistNote: null,
  clientNote: null,
  sharedAt: null,
  expiresAt: null,
  closedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  photoCount: 0,
  uploadCount: 0,
};

const postPhoto = () =>
  mockApiHandler(addPhoto, {
    method: 'POST',
    body: { visit_id: 'visit_1', asset_url: PHOTO.assetUrl },
  });

describe('a repeated request writes no second audit entry', () => {
  beforeEach(() => {
    spies.addPhoto.mockReset();
    spies.createSession.mockReset();
    spies.audit.mockClear();
    __setPermission(true);
  });

  it('visit result photo: stored once, audited once', async () => {
    __setCurrentUser(makeCurrentUserOutput(makeStylistCurrentUser()));
    spies.addPhoto.mockResolvedValueOnce({
      success: true,
      data: { photo: PHOTO, duplicate: false },
    });
    spies.addPhoto.mockResolvedValueOnce({
      success: true,
      data: { photo: PHOTO, duplicate: true },
    });

    const first = await postPhoto();
    const repeat = await postPhoto();

    expect([first.status, repeat.status]).toEqual([201, 201]);
    expect(repeat.data).toEqual({ photo: PHOTO });
    expect(spies.audit).toHaveBeenCalledTimes(1);
  });

  it('session create: an existing session returned is not audited as created', async () => {
    __setCurrentUser(makeCurrentUserOutput(makeClientCurrentUser()));
    spies.createSession.mockResolvedValueOnce({
      success: true,
      data: { session: SESSION, created: true },
    });
    spies.createSession.mockResolvedValueOnce({
      success: true,
      data: { session: SESSION, created: false },
    });

    const first = await mockApiHandler(createSession, {
      method: 'POST',
      body: {},
    });
    const repeat = await mockApiHandler(createSession, {
      method: 'POST',
      body: {},
    });

    expect([first.status, repeat.status]).toEqual([201, 201]);
    expect(repeat.data).toEqual({ session: SESSION });
    expect(spies.audit).toHaveBeenCalledTimes(1);
  });
});
