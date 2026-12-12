import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS } from '@kernel/application/auth/auth.config';
import type { EVENT_INFO_TYPE } from '@kernel/domain/commands-and-queries/cqrs.types';
import {
  getUserQueryRetryDelay,
  shouldRetryUserQuery,
} from './user-retry-policy';
import { queryClient } from './queryClient.config';

const ioError = (event: EVENT_INFO_TYPE, data?: unknown): Error =>
  Object.assign(new Error(event), { httpError: { event, data } });

const AUTH_UNAVAILABLE = APP_EVENTS.INFO.SESSION.AUTH_UNAVAILABLE;
const RATE_LIMITED = APP_EVENTS.INFO.APPLICATION.RATE_LIMIT_EXCEEDED_INFO;

// Jitter stretches a delay by a factor in [1, 1.5). Random pinned to 0 keeps the exact base delays
// asserted below; the jitter block pins other values to check the range.
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('user query retry: AUTH_UNAVAILABLE', () => {
  it('retries a read twice, then stops', () => {
    const error = ioError(AUTH_UNAVAILABLE, { retryAfter: 5 });
    expect(AUTH_UNAVAILABLE).toBe('AUTH_UNAVAILABLE');
    expect(shouldRetryUserQuery(0, error)).toBe(true);
    expect(shouldRetryUserQuery(1, error)).toBe(true);
    expect(shouldRetryUserQuery(2, error)).toBe(false);
  });

  it('waits as long as the server asked, bounded, with the kernel default as fallback', () => {
    expect(
      getUserQueryRetryDelay(0, ioError(AUTH_UNAVAILABLE, { retryAfter: 7 }))
    ).toBe(7_000);
    expect(
      getUserQueryRetryDelay(0, ioError(AUTH_UNAVAILABLE, { retryAfter: 900 }))
    ).toBe(60_000);
    expect(getUserQueryRetryDelay(1, ioError(AUTH_UNAVAILABLE))).toBe(
      AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS * 1000
    );
  });

  it('keeps the existing contract for other events', () => {
    expect(
      shouldRetryUserQuery(0, ioError(APP_EVENTS.INFO.USER.LOGIN_FIRST))
    ).toBe(false);
    const generic = ioError(APP_EVENTS.INFO.APPLICATION.GENERAL_ERROR);
    expect(shouldRetryUserQuery(0, generic)).toBe(true);
    expect(shouldRetryUserQuery(1, generic)).toBe(false);
    expect(getUserQueryRetryDelay(1, generic)).toBe(2_000);
  });

  it('the query client uses this delay for reads and never replays a mutation', () => {
    const defaults = queryClient.getDefaultOptions();
    expect(defaults.queries?.retryDelay).toBe(getUserQueryRetryDelay);
    expect(defaults.mutations?.retry).toBe(false);
  });
});

describe('user query retry: jitter and 429 retryAfter', () => {
  it('stretches every delay by a factor in [1, 1.5), never below the base delay', () => {
    const generic = ioError(APP_EVENTS.INFO.APPLICATION.GENERAL_ERROR);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(getUserQueryRetryDelay(0, generic)).toBe(1_250);
    expect(
      getUserQueryRetryDelay(0, ioError(AUTH_UNAVAILABLE, { retryAfter: 8 }))
    ).toBe(10_000);
    vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const high = getUserQueryRetryDelay(1, generic);
    expect(high).toBeGreaterThanOrEqual(2_000);
    expect(high).toBeLessThanOrEqual(3_000);
  });

  it('waits at least the 429 retryAfter, capped at 30 s', () => {
    expect(
      getUserQueryRetryDelay(0, ioError(RATE_LIMITED, { retryAfter: 12 }))
    ).toBe(12_000);
    expect(
      getUserQueryRetryDelay(0, ioError(RATE_LIMITED, { retryAfter: 900 }))
    ).toBe(30_000);
  });

  it('keeps the plain backoff for a 429 without a usable retryAfter', () => {
    expect(getUserQueryRetryDelay(0, ioError(RATE_LIMITED))).toBe(1_000);
    expect(
      getUserQueryRetryDelay(0, ioError(RATE_LIMITED, { retryAfter: 'soon' }))
    ).toBe(1_000);
    expect(
      getUserQueryRetryDelay(0, ioError(RATE_LIMITED, { retryAfter: 0 }))
    ).toBe(1_000);
  });

  it('does not let a short retryAfter shorten the backoff', () => {
    expect(
      getUserQueryRetryDelay(3, ioError(RATE_LIMITED, { retryAfter: 1 }))
    ).toBe(8_000);
  });

  it('still retries a 429 once only', () => {
    const error = ioError(RATE_LIMITED, { retryAfter: 12 });
    expect(shouldRetryUserQuery(0, error)).toBe(true);
    expect(shouldRetryUserQuery(1, error)).toBe(false);
  });
});
