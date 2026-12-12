/**
 * Bounce-rate breaker: one state per process, not per server bundle (the DECISION at
 * `breaker` in email-circuit-breaker.ts). Next evaluates the module once for instrumentation
 * and once for pages/api; a re-imported module stands in for the second bundle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/environment/environment.config', () => ({
  ENV_VARS: {
    MAILGUN_API_KEY: 'key-test',
    MAILGUN_API_BASE_URL: 'https://api.eu.mailgun.net',
    MAILGUN_DOMAIN: 'mg.example.com',
  },
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));
vi.mock('@app/event-log/event-log-io.wrapper', () => ({
  recordAuditEvent_IO: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@app/event-log/system-actor', () => ({
  resolveSystemActorId_IO: vi.fn().mockResolvedValue('system'),
}));

describe('email circuit breaker — one state for both server bundles', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'));
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ items: [], paging: {} }),
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a poll done by one copy is the reading of the other, which does not poll again', async () => {
    const first = await import('@app/email-handler/email-circuit-breaker');
    await first.refreshBounceRateCache();
    const polls = fetchMock.mock.calls.length;
    expect(polls).toBeGreaterThan(0);
    const reading = first.getEmailDeliverabilityInfo();
    expect(reading.last_check_at).not.toBeNull();

    vi.resetModules();
    const second = await import('@app/email-handler/email-circuit-breaker');
    expect(second.refreshBounceRateCache).not.toBe(
      first.refreshBounceRateCache
    );
    expect(second.getEmailDeliverabilityInfo()).toEqual(reading);
    // Inside the cache window the second copy has nothing to refresh.
    second.triggerBounceRateRefresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock.mock.calls.length).toBe(polls);
  });
});
