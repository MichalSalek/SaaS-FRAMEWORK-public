/**
 * The optional `preAuth` gate (step 2b): it runs before the method check, auth and payload
 * validation, so a feature kill-switch can answer one 404 whoever calls and whatever they send. A
 * gate that lets the request through changes nothing. Runs the REAL middleware; auth and permission
 * stubs come from setup.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMocks, type RequestMethod } from 'node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import type { ValidationFunction } from '@kernel/policies/validation.policy';
import { __resetCurrentUser, __setPermission } from '../../test-utils/setup';
import { HTTPRequestHandlerMiddleware } from './request.middleware';

const run = async (
  preAuth: ((res: NextApiResponse) => Promise<boolean>) | undefined,
  method: RequestMethod = 'POST'
) => {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method,
    url: '/api/v1/test',
  });
  req.body = { anything: 1 };
  const validationFunction = vi.fn<ValidationFunction<unknown>>(() => ({
    __isValid: false,
    __general: '',
  }));
  const businessLogic = vi.fn(async () => {});
  await HTTPRequestHandlerMiddleware(req, res, {
    contestedHTTPMethod: 'post',
    eventName: APP_EVENTS.QUERIES.FAVORITE.FAVORITE_GET_RECORDS,
    validationFunction,
    businessLogic,
    ...(preAuth !== undefined && { preAuth }),
  });
  return { res, validationFunction, businessLogic };
};

const stopWith404 = vi.fn(async (res: NextApiResponse) => {
  res.status(404).json({ event: APP_EVENTS.INFO.APPLICATION.NOT_FOUND });
  return false;
});

describe('request.middleware: the preAuth gate', () => {
  beforeEach(() => {
    stopWith404.mockClear();
    __resetCurrentUser(); // anonymous
    __setPermission(null); // the real matrix: without the gate this call is a 401
  });

  it('a gate that answers stops everything: no auth verdict, no validation, no logic', async () => {
    const { res, validationFunction, businessLogic } = await run(stopWith404);
    expect(res._getStatusCode()).toBe(404);
    expect(validationFunction).not.toHaveBeenCalled();
    expect(businessLogic).not.toHaveBeenCalled();
  });

  it('it also answers before the method check (a wrong verb is the same 404, not 405)', async () => {
    const { res } = await run(stopWith404, 'GET');
    expect(res._getStatusCode()).toBe(404);
    expect(res.getHeader('Allow')).toBeUndefined();
  });

  it('a gate that lets the request through changes nothing (anonymous is still 401)', async () => {
    const pass = vi.fn(async () => true);
    const { res, businessLogic } = await run(pass);
    expect(pass).toHaveBeenCalledTimes(1);
    expect(res._getStatusCode()).toBe(401);
    expect(businessLogic).not.toHaveBeenCalled();
  });

  it('a throwing gate fails closed: 500 and nothing runs', async () => {
    const { res, businessLogic } = await run(async () => {
      throw new Error('flag store down');
    });
    expect(res._getStatusCode()).toBe(500);
    expect(businessLogic).not.toHaveBeenCalled();
  });

  it('without a gate the middleware behaves as before', async () => {
    const { res } = await run(undefined);
    expect(res._getStatusCode()).toBe(401);
  });
});
