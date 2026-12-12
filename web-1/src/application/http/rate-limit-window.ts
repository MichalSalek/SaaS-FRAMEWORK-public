/**
 * Seconds until a rolling-window quota frees a slot: the moment its oldest counted entry leaves
 * the window. At least 1, so a client never gets `Retry-After: 0` while still refused.
 */
export const secondsUntilWindowFrees = (
  oldestInWindow: Date | undefined,
  windowMs: number,
  now: number = Date.now()
): number =>
  Math.max(
    1,
    Math.ceil(((oldestInWindow?.getTime() ?? now) + windowMs - now) / 1000)
  );
