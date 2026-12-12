/**
 * getCurrentUser_IO keeps three outcomes apart:
 * ANONYMOUS (credentials do not resolve), AUTHENTICATED, and UNAVAILABLE (our own
 * infrastructure failed while resolving them). Before, every exception collapsed into the
 * anonymous shape and the middleware answered a database outage with 401 LOGIN_FIRST.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextApiRequest, NextApiResponse } from 'next';
import { APIError } from 'better-auth/api';
import { makeStylistAccount, makeUser } from '../../../test-utils/fixtures';

// setup.ts replaces this module with inert stubs for handler tests; this file
// exercises the real implementation.
vi.unmock('@domain/user/operations/user-session.operations');

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  readAuthUser_IO: vi.fn(),
  readRequestGrantingSalons_IO: vi.fn(),
}));

vi.mock('@app/auth/better-auth/better-auth.config', () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock('./user-auth-read.query', () => ({
  readAuthUser_IO: mocks.readAuthUser_IO,
}));
vi.mock('@app/pricing/effective-plan.resolver', () => ({
  readRequestGrantingSalons_IO: mocks.readRequestGrantingSalons_IO,
}));

import { getCurrentUser_IO } from './user-session.operations';

const USER = makeUser();
const BA_RESULT = {
  user: { id: USER.id },
  session: {
    id: 'sess_1',
    token: 'tok_live',
    expiresAt: new Date('2030-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
};

const call = () =>
  getCurrentUser_IO({
    req: {
      headers: { authorization: 'Bearer tok_live' },
    } as unknown as NextApiRequest,
    res: {} as NextApiResponse,
  });

describe('getCurrentUser_IO outcomes', () => {
  beforeEach(() => {
    mocks.getSession.mockReset();
    mocks.readAuthUser_IO.mockReset();
    mocks.readRequestGrantingSalons_IO.mockReset();
    mocks.readRequestGrantingSalons_IO.mockResolvedValue([]);
  });

  it('getSession throwing a database error -> UNAVAILABLE at SESSION (not anonymous)', async () => {
    mocks.getSession.mockRejectedValue(
      new Error('relation "Session" does not exist')
    );
    const out = await call();
    expect(out).toEqual({ status: 'UNAVAILABLE', stage: 'SESSION' });
  });

  it('getSession throwing Better Auth 500 (wrapped adapter failure) -> UNAVAILABLE', async () => {
    mocks.getSession.mockRejectedValue(
      new APIError('INTERNAL_SERVER_ERROR', {
        message: 'FAILED_TO_GET_SESSION',
      })
    );
    const out = await call();
    expect(out).toEqual({ status: 'UNAVAILABLE', stage: 'SESSION' });
  });

  it('Better Auth refusing the session (401 APIError) -> ANONYMOUS', async () => {
    mocks.getSession.mockRejectedValue(
      new APIError('UNAUTHORIZED', { message: 'FAILED_TO_GET_SESSION' })
    );
    const out = await call();
    expect(out.status).toBe('ANONYMOUS');
  });

  it('no session -> ANONYMOUS', async () => {
    mocks.getSession.mockResolvedValue(null);
    const out = await call();
    expect(out.status).toBe('ANONYMOUS');
    expect(mocks.readAuthUser_IO).not.toHaveBeenCalled();
  });

  it('the user read throwing -> UNAVAILABLE at USER', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    mocks.readAuthUser_IO.mockRejectedValue(new Error('connection terminated'));
    const out = await call();
    expect(out).toEqual({ status: 'UNAVAILABLE', stage: 'USER' });
  });

  it('confirmed session whose user row is gone -> ANONYMOUS', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    mocks.readAuthUser_IO.mockResolvedValue(null);
    const out = await call();
    expect(out.status).toBe('ANONYMOUS');
  });

  it('effective plan read throwing -> UNAVAILABLE at PLAN (never served on a partial plan)', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account: makeStylistAccount({ created_by_user_id: USER.id }),
      client_account: null,
    });
    mocks.readRequestGrantingSalons_IO.mockRejectedValue(
      new Error('relation "StaffMember" does not exist')
    );
    const out = await call();
    expect(out).toEqual({ status: 'UNAVAILABLE', stage: 'PLAN' });
  });

  it('confirmed session and user -> AUTHENTICATED with the mapped session', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account: null,
      client_account: null,
    });
    const out = await call();
    expect(out.status).toBe('AUTHENTICATED');
    if (out.status !== 'AUTHENTICATED') {
      return;
    }
    expect(out.output.user.id).toBe(USER.id);
    expect(out.output.session.token).toBe('tok_live');
    expect(out.output.currentUser.id).toBe(USER.id);
  });

  it('stylist -> the live effective plan is merged into her account (read every request, no cache)', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    const stylist_account = makeStylistAccount({ created_by_user_id: USER.id });
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account,
      client_account: null,
    });
    mocks.readRequestGrantingSalons_IO.mockResolvedValue([
      {
        accepted_at: new Date(0),
        is_active: true,
        owner_plan: 'STUDIO',
        owner_subscription_status: 'ACTIVE',
        salon_account_id: 'sa_salon',
        salon_name: 'Salon',
      },
    ]);
    await call();
    await call();
    expect(mocks.readRequestGrantingSalons_IO).toHaveBeenCalledTimes(2);
    expect(mocks.readRequestGrantingSalons_IO).toHaveBeenCalledWith(USER.id);
    const out = await call();
    expect(out.status).toBe('AUTHENTICATED');
    if (out.status === 'AUTHENTICATED') {
      expect(out.output.user.stylist_account?.effective_pricing_plan).toBe(
        'STUDIO'
      );
    }
  });

  it('starts the plan read together with the user read, not after it', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    let releaseUser: (value: unknown) => void = () => undefined;
    mocks.readAuthUser_IO.mockReturnValue(
      new Promise(resolve => {
        releaseUser = resolve;
      })
    );
    const pending = call();
    await vi.waitFor(() =>
      expect(mocks.readAuthUser_IO).toHaveBeenCalledTimes(1)
    );
    // The user read has not answered yet and the plan read is already out.
    expect(mocks.readRequestGrantingSalons_IO).toHaveBeenCalledTimes(1);
    releaseUser({
      ...USER,
      stylist_account: makeStylistAccount({ created_by_user_id: USER.id }),
      client_account: null,
    });
    expect((await pending).status).toBe('AUTHENTICATED');
    expect(mocks.readRequestGrantingSalons_IO).toHaveBeenCalledTimes(1);
  });

  it('a client hint skips the early plan read; an account row it missed is still resolved', async () => {
    mocks.getSession.mockResolvedValue({
      ...BA_RESULT,
      user: { id: USER.id, account_type: 'CLIENT' },
    });
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account: null,
      client_account: null,
    });
    expect((await call()).status).toBe('AUTHENTICATED');
    expect(mocks.readRequestGrantingSalons_IO).not.toHaveBeenCalled();

    // Dual-role row: the hint said client, the row holds a stylist account.
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account: makeStylistAccount({ created_by_user_id: USER.id }),
      client_account: null,
    });
    const out = await call();
    expect(mocks.readRequestGrantingSalons_IO).toHaveBeenCalledTimes(1);
    expect(out.status).toBe('AUTHENTICATED');
    if (out.status === 'AUTHENTICATED') {
      expect(
        out.output.user.stylist_account?.effective_pricing_plan
      ).toBeDefined();
    }
  });

  it('a failed early plan read does not fail a user without a stylist account', async () => {
    mocks.getSession.mockResolvedValue(BA_RESULT);
    mocks.readAuthUser_IO.mockResolvedValue({
      ...USER,
      stylist_account: null,
      client_account: null,
    });
    mocks.readRequestGrantingSalons_IO.mockRejectedValue(new Error('down'));
    expect((await call()).status).toBe('AUTHENTICATED');
  });

  // DECISION under test (user-session.operations.ts): the session comes ONLY from the
  // Authorization header. A stand-in for Better Auth authenticates a request by a bearer
  // token OR by the `session_token` cookie, like the real thing; the function must make the
  // cookie path unreachable.
  describe('session source: Authorization header only', () => {
    const baSessionFromHeaders = ({ headers }: { headers: Headers }) => {
      const bearer = headers.get('authorization')?.startsWith('Bearer ');
      const cookie = headers.get('cookie')?.includes('session_token=');
      return Promise.resolve(bearer || cookie ? BA_RESULT : null);
    };
    const callWith = (headers: Record<string, string>) =>
      getCurrentUser_IO({
        req: { headers } as unknown as NextApiRequest,
        res: {} as NextApiResponse,
      });

    beforeEach(() => {
      mocks.getSession.mockImplementation(baSessionFromHeaders);
      mocks.readAuthUser_IO.mockResolvedValue({
        ...USER,
        stylist_account: null,
        client_account: null,
      });
    });

    it('cookie-only request (session_token cookie, no bearer) -> ANONYMOUS, no user lookup', async () => {
      const out = await callWith({
        cookie: 'better-auth.session_token=abc.def',
      });
      expect(out.status).toBe('ANONYMOUS');
      expect(mocks.readAuthUser_IO).not.toHaveBeenCalled();
    });

    it('bearer request -> AUTHENTICATED', async () => {
      const out = await callWith({ authorization: 'Bearer tok_live' });
      expect(out.status).toBe('AUTHENTICATED');
    });

    it('bearer + cookie -> AUTHENTICATED and Better Auth never sees the cookie header', async () => {
      const out = await callWith({
        authorization: 'Bearer tok_live',
        cookie: 'better-auth.session_token=abc.def; other=1',
      });
      expect(out.status).toBe('AUTHENTICATED');
      const forwarded = mocks.getSession.mock.calls[0]?.[0] as {
        headers: Headers;
      };
      expect(forwarded.headers.has('cookie')).toBe(false);
      expect(forwarded.headers.get('authorization')).toBe('Bearer tok_live');
    });
  });
});
