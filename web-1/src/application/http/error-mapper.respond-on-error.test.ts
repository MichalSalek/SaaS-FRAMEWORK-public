/**
 * respondOnError: the early-return guard for single-branch-success handlers. Moved from
 * define-handler.ts (removed: no route used defineHandler); it lives next to mapErrorToResponse.
 */
import { describe, expect, it } from 'vitest';
import { createMocks } from 'node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import { failure, success } from '@kernel/application/result.types';
import type { DatabaseError } from '@kernel/application/common-errors.types';
import { respondOnError } from './error-mapper';

describe('respondOnError', () => {
  it('failed result -> maps the error to a response and returns true', () => {
    const { res } = createMocks<NextApiRequest, NextApiResponse>();
    const result = failure<DatabaseError>({
      type: 'DATABASE_ERROR',
      operation: 'test',
    });
    expect(respondOnError(res, result)).toBe(true);
    expect(res._getStatusCode()).toBeGreaterThanOrEqual(400);
  });

  it('successful result -> returns false and writes nothing', () => {
    const { res } = createMocks<NextApiRequest, NextApiResponse>();
    expect(respondOnError(res, success({ ok: true }))).toBe(false);
    expect(res._isEndCalled()).toBe(false);
  });
});
