/**
 * BOOKING_ENABLED off is an indistinguishable 404. The gate is the `preAuth` of every appointment
 * endpoint, so it answers before the method check, auth and body validation: an anonymous call, an
 * invalid body or query, a wrong verb and a valid call all get the SAME 404 envelope. The real
 * handlers run through the real middleware over a stubbed database and the real permission matrix
 * for the anonymous case. The flag is read through the 60 s cache (one query for many calls).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import createHandler from '../../pages/api/v1/appointment/create/index';
import listHandler from '../../pages/api/v1/appointment/list/index';
import proposeHandler from '../../pages/api/v1/appointment/propose-time/index';
import setStatusHandler from '../../pages/api/v1/appointment/set-status/index';
import { invalidateFeatureFlagCache } from '@app/feature-flags/feature-flags.cache';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { mockApiHandler, mockDb } from '../mockApiHandler';
import {
  __resetCurrentUser,
  __setCurrentUser,
  __setPermission,
} from '../setup';
import { makeCurrentUserOutput } from '../fixtures';
import { DAY, STYLIST_USER } from '../appointment.fixture';

const inDays = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString();

const REQUESTS = [
  ['create', createHandler, { method: 'POST', body: { starts_at: inDays(3) } }],
  [
    'set-status',
    setStatusHandler,
    {
      method: 'POST',
      body: { appointment_id: 'apt_1', revision: 1, action: 'CANCEL' },
    },
  ],
  [
    'propose-time',
    proposeHandler,
    {
      method: 'POST',
      body: { appointment_id: 'apt_1', revision: 1, starts_at: inDays(5) },
    },
  ],
  ['list', listHandler, { method: 'GET', query: {} }],
] as const;

const appointment = {
  findUnique: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
};

const stubFlag = (isEnabled: boolean) => {
  const findMany = vi.fn(async () => [
    { key: FEATURE_FLAG_KEYS.BOOKING_ENABLED, is_enabled: isEnabled },
  ]);
  mockDb({
    featureFlag: { findMany },
    impersonationBackup: { findFirst: async () => null },
    appointment,
  });
  return findMany;
};

const asStylist = () => {
  __setCurrentUser(makeCurrentUserOutput(STYLIST_USER));
  __setPermission(true);
};

const asAnonymous = () => {
  __resetCurrentUser();
  // The real matrix: without a session an appointment route answers 401 LOGIN_FIRST.
  __setPermission(null);
};

describe('BOOKING_ENABLED off: one 404 for every caller and every request', () => {
  beforeEach(() => {
    invalidateFeatureFlagCache();
    vi.clearAllMocks();
  });

  it.each(REQUESTS)(
    '%s: an anonymous call is the same 404 as a valid one, not 401',
    async (_name, handler, request) => {
      stubFlag(false);
      asStylist();
      const valid = await mockApiHandler(handler, { ...request });
      asAnonymous();
      const anonymous = await mockApiHandler(handler, { ...request });

      expect(valid.status).toBe(404);
      expect(valid.event).toBe(APP_EVENTS.INFO.APPLICATION.NOT_FOUND);
      expect(anonymous.status).toBe(404);
      expect(anonymous.raw).toEqual(valid.raw);
      for (const fn of Object.values(appointment)) {
        expect(fn).not.toHaveBeenCalled();
      }
    }
  );

  it.each(REQUESTS)(
    '%s: an invalid body or query is the same 404, not 400',
    async (_name, handler, request) => {
      stubFlag(false);
      asStylist();
      const valid = await mockApiHandler(handler, { ...request });
      const invalid = await mockApiHandler(handler, {
        method: request.method,
        body: { starts_at: 42, revision: 'x', appointment_id: {} },
        query: { from: 'not-a-date', to: ['x', 'y'] },
      });
      expect(invalid.status).toBe(404);
      expect(invalid.raw).toEqual(valid.raw);
    }
  );

  it.each(REQUESTS)(
    '%s: a wrong verb is the same 404, not 405',
    async (_name, handler, request) => {
      stubFlag(false);
      asStylist();
      const valid = await mockApiHandler(handler, { ...request });
      const wrongVerb = await mockApiHandler(handler, {
        method: request.method === 'GET' ? 'POST' : 'GET',
      });
      expect(wrongVerb.status).toBe(404);
      expect(wrongVerb.raw).toEqual(valid.raw);
    }
  );

  it('with the flag ON the same anonymous call is a 401: the 404 above is the gate, not the route', async () => {
    stubFlag(true);
    asAnonymous();
    const { status } = await mockApiHandler(listHandler, { method: 'GET' });
    expect(status).toBe(401);
  });

  it('the flag is read through the cache: five calls cost one featureFlag query', async () => {
    const findMany = stubFlag(false);
    asAnonymous();
    for (let call = 0; call < 5; call += 1) {
      await mockApiHandler(listHandler, { method: 'GET' });
    }
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
