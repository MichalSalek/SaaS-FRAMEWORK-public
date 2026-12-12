import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useNow } from './useNow';

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T23:59:30.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves forward once a minute', () => {
    const { result } = renderHook(() => useNow());
    const first = result.current.getTime();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.getTime() - first).toBe(60_000);
  });

  it('catches up the moment the tab becomes visible again', () => {
    const { result } = renderHook(() => useNow());
    const first = result.current.getTime();
    // A throttled background tab: the clock moved on, the timer did not fire.
    vi.setSystemTime(first + 3 * 60 * 60_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.getTime() - first).toBe(3 * 60 * 60_000);
  });

  it('stops ticking after unmount', () => {
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useNow());
    unmount();
    expect(remove).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function)
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
