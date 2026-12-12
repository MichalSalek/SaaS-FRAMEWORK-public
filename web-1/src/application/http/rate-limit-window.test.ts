import { describe, expect, it } from 'vitest';
import { secondsUntilWindowFrees } from './rate-limit-window';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

describe('secondsUntilWindowFrees', () => {
  it('counts down to the moment the oldest entry leaves the window', () => {
    expect(
      secondsUntilWindowFrees(new Date(NOW - 59 * 60_000), HOUR, NOW)
    ).toBe(60);
  });

  it('falls back to the whole window when the oldest entry is unknown', () => {
    expect(secondsUntilWindowFrees(undefined, HOUR, NOW)).toBe(3600);
  });

  it('never returns less than one second', () => {
    expect(secondsUntilWindowFrees(new Date(NOW - 2 * HOUR), HOUR, NOW)).toBe(
      1
    );
  });
});
