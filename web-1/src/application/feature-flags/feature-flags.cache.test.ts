/**
 * getFeatureFlags — concurrent callers on an expired cache share one database read, and an
 * invalidation during that read is not answered from it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mockDb } from '../../test-utils/mockApiHandler';
import {
  getFeatureFlags,
  invalidateFeatureFlagCache,
} from './feature-flags.cache';

type FlagRow = { key: string; is_enabled: boolean };

describe('getFeatureFlags', () => {
  let pending: Array<(rows: FlagRow[]) => void>;
  const findMany = vi.fn(
    () =>
      new Promise<FlagRow[]>(resolve => {
        pending.push(resolve);
      })
  );

  beforeEach(() => {
    pending = [];
    findMany.mockClear();
    invalidateFeatureFlagCache();
    mockDb({ featureFlag: { findMany } });
  });

  it('issues one read for callers that arrive while it is in flight', async () => {
    const calls = [getFeatureFlags(), getFeatureFlags(), getFeatureFlags()];
    expect(findMany).toHaveBeenCalledTimes(1);

    pending[0]?.([{ key: 'booking_enabled', is_enabled: true }]);
    const results = await Promise.all(calls);

    expect(results.map(r => r.get('booking_enabled'))).toEqual([
      true,
      true,
      true,
    ]);
    await getFeatureFlags();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('reads again after an invalidation that arrived during a read', async () => {
    const stale = getFeatureFlags();
    invalidateFeatureFlagCache();
    const fresh = getFeatureFlags();
    expect(findMany).toHaveBeenCalledTimes(2);

    pending[0]?.([{ key: 'booking_enabled', is_enabled: false }]);
    pending[1]?.([{ key: 'booking_enabled', is_enabled: true }]);
    await stale;
    expect((await fresh).get('booking_enabled')).toBe(true);
    // The cache holds the read that started after the toggle, not the older one.
    expect((await getFeatureFlags()).get('booking_enabled')).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed read', async () => {
    findMany.mockImplementationOnce(() => Promise.reject(new Error('down')));
    await expect(getFeatureFlags()).rejects.toThrow('down');

    const next = getFeatureFlags();
    pending[0]?.([]);
    await expect(next).resolves.toBeInstanceOf(Map);
  });
});
