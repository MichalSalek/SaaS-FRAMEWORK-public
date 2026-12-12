import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextApiResponse } from 'next';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';

const mocks = vi.hoisted(() => ({ flags: vi.fn(), notFound: vi.fn() }));
vi.mock('./feature-flags.cache', () => ({ getFeatureFlags: mocks.flags }));
vi.mock('@app/http/http.responses.utils', () => ({
  respondNotFound: mocks.notFound,
}));
import { isBookingEnabled, requireBookingEnabled } from './feature-flags.guard';

const res = {} as NextApiResponse;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isBookingEnabled / requireBookingEnabled', () => {
  it('is on only when the flag row says so', async () => {
    mocks.flags.mockResolvedValue(
      new Map([[FEATURE_FLAG_KEYS.BOOKING_ENABLED, true]])
    );
    expect(await isBookingEnabled()).toBe(true);
    expect(await requireBookingEnabled(res)).toBe(true);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('is off for a false flag and for a missing row (fail-closed default)', async () => {
    for (const flags of [
      new Map([[FEATURE_FLAG_KEYS.BOOKING_ENABLED, false]]),
      new Map<string, boolean>(),
    ]) {
      mocks.flags.mockResolvedValue(flags);
      expect(await isBookingEnabled()).toBe(false);
    }
  });

  it('the handler guard answers 404 and tells the handler to return while it is off', async () => {
    mocks.flags.mockResolvedValue(new Map<string, boolean>());
    expect(await requireBookingEnabled(res)).toBe(false);
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it('a failing flag read propagates (the handler answers 500, nothing runs)', async () => {
    mocks.flags.mockRejectedValue(new Error('db down'));
    await expect(isBookingEnabled()).rejects.toThrow('db down');
    await expect(requireBookingEnabled(res)).rejects.toThrow('db down');
  });
});
