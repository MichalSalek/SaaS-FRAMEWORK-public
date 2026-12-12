/**
 * Email Circuit Breaker: Mailgun bounce-rate protection.
 *
 * Queries the Mailgun Events API for failed/bounced sends in a 24h sliding window and drives a
 * 3-state breaker: CLOSED (< 3%, sending enabled), WARNING (3 to < 5%, admin alerted, sending
 * continues), OPEN (>= 5%, non-critical sends blocked).
 *
 * DECISION: threshold = 5% because Mailgun suspends sending domains at 5%+ hard bounce rate
 * (https://help.mailgun.com/hc/en-us/articles/360011297994); OPEN at exactly that value. Window =
 * 24h rolling: 1h is too noisy, 48h too slow, and 24h matches Mailgun's own reputation period.
 *
 * DECISION: the in-memory cache is acceptable while the deployment is single-instance. Fail-open on
 * API error is intentional: an unavailable stats endpoint must not block transactional sends. On
 * poll failure the last known state is KEPT and CLOSED is used only with no prior reading.
 */

import { ENV_VARS } from '@app/environment/environment.config';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { TIME } from '@kernel/application/constants.config';
import { recordAuditEvent_IO } from '@app/event-log/event-log-io.wrapper';
import { resolveSystemActorId_IO } from '@app/event-log/system-actor';
import type { EmailCategory } from '@kernel/domain/email/email-schedule.config';
import type {
  EmailCircuitState,
  EmailDeliverabilityInfo,
} from '@kernel/models/admin/admin.dto';
import { getMailgunDailyLimitInfo } from './mailgun-daily-limit.breaker';

// ── Thresholds ────────────────────────────────────────────────────────────────

/** Bounce rate (%) at which circuit enters WARNING state. */
const BOUNCE_RATE_WARNING_PCT = 3;

/** Bounce rate (%) at which circuit enters OPEN state (matches Mailgun suspension limit). */
const BOUNCE_RATE_OPEN_PCT = 5;

/**
 * Minimum sends in the 24h window before the bounce rate is trusted to move the
 * circuit off CLOSED.
 *
 * DECISION: below this floor the ratio is statistical noise (1 bounce out of 1 send = 100% would
 * trip OPEN and block ALL non-critical sends on a false signal). Mailgun, whose Events API feeds
 * this breaker, is a low-volume fallback behind Resend, so tiny samples are the norm. 20 means a
 * single bounce (5%) needs a real cluster to trip, yet the breaker still reacts within a day of
 * genuine volume.
 */
const BOUNCE_RATE_MIN_SAMPLE = 20;

/** Cache TTL: re-poll Mailgun every 60 minutes. */
const CACHE_TTL_MS = TIME.MS_PER_HOUR;

/** Mailgun Events API request timeout: 2s. Must be short — called in email send path. */
const MAILGUN_API_TIMEOUT_MS = 2_000;

/** How far back to look for bounce events (24h rolling window). */
const WINDOW_HOURS = 24;

// ── Critical categories — always pass circuit breaker regardless of state ─────

/**
 * Email categories that bypass OPEN circuit state.
 * These are high-urgency user-initiated sends where blocking would cause
 * direct customer harm (locked out, failed payment unacknowledged).
 *
 * DECISION: scope = TRANSACTIONAL only (magic link, payment failure, plan-change confirmations,
 * dunning). TRIAL_SEQUENCE and MARKETING can pause during a bounce incident without customer
 * harm. Review this list when new EmailCategory values are added.
 */
const CRITICAL_CATEGORIES: readonly EmailCategory[] = [
  'TRANSACTIONAL',
] as const;

// ── In-memory cache state ─────────────────────────────────────────────────────

type BounceRateCache = {
  state: EmailCircuitState;
  bounce_rate_pct: number;
  total_sent: number;
  hard_bounces: number;
  polled_at: Date;
  message: string;
};

type BreakerState = {
  cache: BounceRateCache | null;
  /**
   * In-flight refresh promise. Concurrent sends share one refresh instead of
   * each firing its own Mailgun poll (which would multiply API load and latency).
   */
  refreshInFlight: Promise<void> | null;
  /**
   * Timestamp of the last completed refresh ATTEMPT (success or failure).
   * Distinct from `cache.polled_at` (last successful reading) so a failing
   * Mailgun API does not keep retrying on every single send, yet a stale-but-
   * good cache is preserved rather than clobbered to CLOSED. Throttles retries
   * to the cache TTL even while the API is down.
   */
  lastAttemptAt: number;
  /** Guard: only log the OPEN event once per state transition (not on every blocked send). */
  openEventRecorded: boolean;
  warningEventRecorded: boolean;
  /**
   * Guard: emit the transport-layer blocked-send audit + report at most ONCE per
   * OPEN episode (not on every suppressed send). Re-armed when the circuit next
   * reads CLOSED — see logStateTransition. Mirrors openEventRecorded (transition)
   * and tripLogged in mailgun-daily-limit.breaker.
   */
  suppressedSendLogged: boolean;
};

// DECISION: the state lives on globalThis, not in module-level variables (the pattern of
// db-availability.state.ts). Next bundles this module separately for instrumentation.ts and for
// pages/api, so each side polled the provider on its own, could disagree about OPEN, and
// recorded the same transition twice. Pinned by email-circuit-breaker.global-state.test.ts.
const globalScope = globalThis as typeof globalThis & {
  __emailCircuitBreakerState?: BreakerState;
};

const breaker: BreakerState = (globalScope.__emailCircuitBreakerState ??= {
  cache: null,
  refreshInFlight: null,
  lastAttemptAt: 0,
  openEventRecorded: false,
  warningEventRecorded: false,
  suppressedSendLogged: false,
});

// ── Mailgun Events API ────────────────────────────────────────────────────────

type MailgunEventsResponse = {
  items?: Array<{
    event?: string;
    severity?: string;
  }>;
  paging?: {
    next?: string;
  };
};

/**
 * Fetch and paginate Mailgun events for the last 24h.
 * Returns { totalSent, hardBounces } — does NOT throw; errors return null.
 *
 * Mailgun events API: GET /v3/{domain}/events?event=failed&severity=permanent&begin={iso}
 * We query 'failed' + severity=permanent for hard bounces.
 * For total_sent we query 'delivered' + 'failed' combined.
 *
 * Note: 'accepted' = accepted by Mailgun, 'delivered' = accepted by recipient MTA.
 * Hard bounce = failed + severity=permanent.
 */
type MailgunStatsResult =
  | { ok: true; totalSent: number; hardBounces: number }
  | {
      ok: false;
      /** `not-configured` = brak kluczy (stan oczekiwany na deployu bez Mailguna). */
      reason: 'not-configured' | 'api-failure';
      /** Konkretny powód ostatniej nieudanej odpowiedzi, jeśli znany. */
      detail: string | null;
    };

const fetchMailgunBounceStats = async (): Promise<MailgunStatsResult> => {
  const apiKey = ENV_VARS.MAILGUN_API_KEY;
  const apiBase = ENV_VARS.MAILGUN_API_BASE_URL;
  const domain = ENV_VARS.MAILGUN_DOMAIN;

  if (!apiKey || !apiBase || !domain) {
    return { ok: false, reason: 'not-configured', detail: null };
  }

  // DECISION: the failure reason of a poll is propagated to the log. A swallowed error produced a
  // warn with an empty payload, undiagnosable (401, 429, timeout or missing config?).
  let failureDetail: string | null = null;

  const windowStart = new Date(Date.now() - WINDOW_HOURS * TIME.MS_PER_HOUR);

  // DECISION: `begin` must be seconds since epoch (or rfc-2822). Mailgun rejects the ISO string
  // from toISOString() with HTTP 400, which made the poll fail open and left the bounce guard
  // blind. Not toUTCString() either: that is rfc-1123, accepted only implicitly.
  const beginParam = String(Math.floor(windowStart.getTime() / 1000));

  const authHeader = 'Basic ' + Buffer.from(`api:${apiKey}`).toString('base64');

  /**
   * Paginate through Mailgun events (max 300 per page).
   * We limit to 3 pages (900 events) to bound latency — if sending > 900
   * emails/24h, the sample is still representative for bounce rate calculation.
   */
  const fetchPage = async (
    url: string
  ): Promise<MailgunEventsResponse | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MAILGUN_API_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          Authorization: authHeader,
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        failureDetail = `HTTP ${res.status} ${res.statusText}`.trim();
        return null;
      }
      return res.json() as Promise<MailgunEventsResponse>;
    } catch (error) {
      failureDetail =
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : 'unknown fetch failure';
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * Count events for one query type, following Mailgun's cursor pagination
   * (max 3 pages = 900 events). Pages within a query MUST be sequential —
   * each page's `paging.next` cursor is required to fetch the following page.
   * Returns null if the first page fails (so we can't trust the count);
   * a mid-pagination failure returns the partial count gathered so far.
   */
  const countEvents = async (firstUrl: string): Promise<number | null> => {
    let count = 0;
    let nextUrl: string | undefined = firstUrl;
    let page = 0;
    while (nextUrl && page < 3) {
      const data = await fetchPage(nextUrl);
      if (!data) {
        // First page failed → no trustworthy data. Later page failed → keep partial.
        return page === 0 ? null : count;
      }
      count += (data.items ?? []).length;
      nextUrl = data.paging?.next;
      page++;
    }
    return count;
  };

  const baseUrl = `${apiBase}/v3/${domain}/events`;
  const hardBounceUrl = `${baseUrl}?event=failed&severity=permanent&begin=${encodeURIComponent(beginParam)}&limit=300`;
  const deliveredUrl = `${baseUrl}?event=delivered&begin=${encodeURIComponent(beginParam)}&limit=300`;
  const failedUrl = `${baseUrl}?event=failed&begin=${encodeURIComponent(beginParam)}&limit=300`;

  // The 3 query types are independent → fetch them concurrently. Within each
  // type pagination is still sequential (cursor-based), so worst-case latency
  // is one query type's full pagination (3 pages × 2s = 6s), not the sum of
  // all three (was 9 sequential page-rounds ≈ 18s).
  const [hardBounces, totalDelivered, totalFailed] = await Promise.all([
    countEvents(hardBounceUrl),
    countEvents(deliveredUrl),
    countEvents(failedUrl),
  ]);

  // If any query's first page failed, we don't have a trustworthy sample —
  // signal failure so the caller keeps the previous cache (fail-open).
  if (hardBounces === null || totalDelivered === null || totalFailed === null) {
    return { ok: false, reason: 'api-failure', detail: failureDetail };
  }

  const totalSent = totalDelivered + totalFailed;

  return { ok: true, totalSent, hardBounces };
};

// ── State calculation ─────────────────────────────────────────────────────────

const calculateState = (
  bounce_rate_pct: number
): { state: EmailCircuitState; message: string } => {
  if (bounce_rate_pct >= BOUNCE_RATE_OPEN_PCT) {
    return {
      state: 'OPEN',
      message: `Bounce rate ${bounce_rate_pct.toFixed(1)}% ≥ ${BOUNCE_RATE_OPEN_PCT}% — domain suspension risk. Non-critical sends blocked.`,
    };
  }
  if (bounce_rate_pct >= BOUNCE_RATE_WARNING_PCT) {
    return {
      state: 'WARNING',
      message: `Bounce rate ${bounce_rate_pct.toFixed(1)}% ≥ ${BOUNCE_RATE_WARNING_PCT}% — approaching Mailgun limit. Investigate bounce sources.`,
    };
  }
  return {
    state: 'CLOSED',
    message: `Bounce rate ${bounce_rate_pct.toFixed(1)}% — within safe range.`,
  };
};

// ── Side effects: event log + alerts ─────────────────────────────────────────

const logStateTransition = (
  state: EmailCircuitState,
  bounce_rate_pct: number
): void => {
  if (state === 'OPEN' && !breaker.openEventRecorded) {
    breaker.openEventRecorded = true;
    breaker.warningEventRecorded = true; // warning was also crossed
    // Fire-and-forget: audit log is best-effort here (tracking, not critical).
    // logStateTransition stays synchronous; resolve the system actor id inside
    // the void chain so the event_log write is attributed (and not silently
    // dropped by the missing-actor guard) without changing this fn's signature.
    void resolveSystemActorId_IO()
      .then(systemActorId =>
        recordAuditEvent_IO({
          eventName: APP_EVENTS.INFO.EMAIL.EMAIL_CIRCUIT_BREAKER_OPEN,
          user: systemActorId ? { id: systemActorId } : null,
          responseBody: {
            bounce_rate_pct,
            threshold_pct: BOUNCE_RATE_OPEN_PCT,
            window_hours: WINDOW_HOURS,
          },
        })
      )
      .catch(() => {
        /* best-effort */
      });
    reportIssueBackend({
      namespace: 'EMAIL_CIRCUIT_BREAKER_OPEN',
      message: `Email circuit breaker OPEN — bounce rate ${bounce_rate_pct.toFixed(1)}%. Non-critical emails blocked.`,
      payload: { bounce_rate_pct, threshold_pct: BOUNCE_RATE_OPEN_PCT },
      mode: 'error',
    });
  } else if (state === 'WARNING' && !breaker.warningEventRecorded) {
    breaker.warningEventRecorded = true;
    void resolveSystemActorId_IO()
      .then(systemActorId =>
        recordAuditEvent_IO({
          eventName: APP_EVENTS.INFO.EMAIL.EMAIL_CIRCUIT_BREAKER_WARNING,
          user: systemActorId ? { id: systemActorId } : null,
          responseBody: {
            bounce_rate_pct,
            threshold_pct: BOUNCE_RATE_WARNING_PCT,
            window_hours: WINDOW_HOURS,
          },
        })
      )
      .catch(() => {
        /* best-effort */
      });
    reportIssueBackend({
      namespace: 'EMAIL_CIRCUIT_BREAKER_WARNING',
      message: `Email circuit breaker WARNING — bounce rate ${bounce_rate_pct.toFixed(1)}%. Admin action recommended.`,
      payload: { bounce_rate_pct, threshold_pct: BOUNCE_RATE_WARNING_PCT },
      mode: 'warn',
    });
  } else if (state === 'CLOSED') {
    // Reset transition guards when circuit closes (episode ended). This also
    // re-arms the transport-layer suppressed-send log for the next OPEN episode.
    breaker.openEventRecorded = false;
    breaker.warningEventRecorded = false;
    breaker.suppressedSendLogged = false;
  }
};

// ── Public API ────────────────────────────────────────────────────────────────

/** True if a refresh attempt is due (no cache, or both cache + last attempt are stale). */
const isRefreshDue = (now: number): boolean => {
  const cacheStale =
    !breaker.cache || now - breaker.cache.polled_at.getTime() >= CACHE_TTL_MS;
  const attemptStale = now - breaker.lastAttemptAt >= CACHE_TTL_MS;
  return cacheStale && attemptStale;
};

const doRefresh = async (): Promise<void> => {
  breaker.lastAttemptAt = Date.now();
  const stats = await fetchMailgunBounceStats();

  if (!stats.ok) {
    // Mailgun not configured / API down / timed out. FAIL-OPEN: do NOT clobber
    // a known-good cache (a real OPEN circuit must survive a transient stats
    // outage). With no prior cache, leave it null — getEmailCircuitState()
    // then returns CLOSED (safe), and the retry is throttled by breaker.lastAttemptAt.
    //
    // Missing configuration is NOT a failure: Mailgun is the fallback (Resend is primary), so a
    // deploy without its keys is a valid state. It is logged as `info` so the `warn` channel
    // carries only real API failures.
    const notConfigured = stats.reason === 'not-configured';
    const stateSuffix = breaker.cache
      ? 'keeping last known circuit state'
      : 'circuit defaults to CLOSED';
    reportIssueBackend({
      namespace: 'EMAIL_CIRCUIT_BREAKER_POLL_FAILED',
      message: notConfigured
        ? `Mailgun bounce stats not configured (MAILGUN_API_KEY / MAILGUN_API_BASE_URL / MAILGUN_DOMAIN) — ${stateSuffix}.`
        : `Mailgun bounce stats poll failed (${stats.detail ?? 'no detail'}) — ${stateSuffix}.`,
      payload: { reason: stats.reason, detail: stats.detail },
      mode: notConfigured ? 'info' : 'warn',
    });
    return;
  }

  const { totalSent, hardBounces } = stats;

  const bounce_rate_pct = totalSent > 0 ? (hardBounces / totalSent) * 100 : 0;

  // Min-sample floor: below BOUNCE_RATE_MIN_SAMPLE the ratio is untrustworthy, so
  // force CLOSED regardless of the value (never call calculateState — a low-sample
  // 100% must NOT trip OPEN). logStateTransition('CLOSED', …) also re-arms the
  // transition guards, matching the normal CLOSED path.
  if (totalSent < BOUNCE_RATE_MIN_SAMPLE) {
    logStateTransition('CLOSED', bounce_rate_pct);
    breaker.cache = {
      state: 'CLOSED',
      bounce_rate_pct,
      total_sent: totalSent,
      hard_bounces: hardBounces,
      polled_at: new Date(),
      message: `Insufficient sample (${totalSent} sends in ${WINDOW_HOURS}h, need ≥ ${BOUNCE_RATE_MIN_SAMPLE}) — circuit forced CLOSED.`,
    };
    return;
  }

  const { state, message } = calculateState(bounce_rate_pct);

  logStateTransition(state, bounce_rate_pct);

  breaker.cache = {
    state,
    bounce_rate_pct,
    total_sent: totalSent,
    hard_bounces: hardBounces,
    polled_at: new Date(),
    message,
  };
};

/**
 * Refresh bounce rate from Mailgun Events API if cache is stale (> 1h).
 *
 * AWAITABLE variant — completes the poll before resolving. Concurrent callers
 * share a single in-flight poll (no thundering herd). Intended for a future
 * cron/sweep that wants to await the refresh; it currently has no runtime
 * caller. The send path uses the non-blocking `triggerBounceRateRefresh()` so
 * it never inherits poll latency, and the health endpoint reads the cached
 * state via `getEmailDeliverabilityInfo()` (same cache, refreshed on the send
 * path). Kept as the awaitable public API for that future sweep — do not delete.
 *
 * GRACEFUL FALLBACK: if Mailgun API is down or times out, the last known
 * circuit state is preserved (or CLOSED if never polled). API downtime never
 * blocks sends, and never silently resets a real OPEN circuit to CLOSED.
 */
export const refreshBounceRateCache = async (): Promise<void> => {
  if (!isRefreshDue(Date.now())) {
    return;
  }

  // Coalesce concurrent refreshes into one shared poll.
  if (!breaker.refreshInFlight) {
    breaker.refreshInFlight = doRefresh().finally(() => {
      breaker.refreshInFlight = null;
    });
  }

  await breaker.refreshInFlight;
};

/**
 * Fire-and-forget cache refresh for the EMAIL SEND PATH.
 *
 * DECISION: the send path reads circuit state WITHOUT inheriting Mailgun poll latency. Awaiting
 * the poll added seconds to user-facing transactional sends that 500 on email failure (risking
 * serverless timeouts), so the refresh is non-blocking and the cached state is read
 * synchronously. The send that triggers a stale-cache refresh decides on the PREVIOUS reading,
 * which is safe because a 24h bounce rate moves over hours. Cold cache means CLOSED (fail-open).
 * Errors are swallowed (doRefresh never throws). The 3 Mailgun query types run via Promise.all
 * (pagination within each stays sequential, cursor-based).
 */
export const triggerBounceRateRefresh = (): void => {
  if (!isRefreshDue(Date.now())) {
    return;
  }
  if (!breaker.refreshInFlight) {
    breaker.refreshInFlight = doRefresh().finally(() => {
      breaker.refreshInFlight = null;
    });
  }
  // Intentionally not awaited. doRefresh() is non-throwing; guard anyway.
  void breaker.refreshInFlight.catch(() => {
    /* non-blocking best-effort */
  });
};

/**
 * Return current circuit breaker state.
 * Reads from in-memory cache — does NOT hit Mailgun API.
 * Defaults to CLOSED if cache is empty (before first poll).
 */
export const getEmailCircuitState = (): EmailCircuitState => {
  return breaker.cache?.state ?? 'CLOSED';
};

/**
 * Check whether an email of a given category can be sent.
 *
 * - CLOSED: all sends allowed
 * - WARNING: all sends allowed (admin alerted separately)
 * - OPEN: only CRITICAL_CATEGORIES are allowed
 *
 * @param category - EmailCategory from the email being sent
 * @returns true if the email may proceed, false if it must be suppressed
 */
export const canSendEmail = (category: EmailCategory): boolean => {
  const state = getEmailCircuitState();
  if (state === 'OPEN') {
    return (CRITICAL_CATEGORIES as readonly string[]).includes(category);
  }
  return true;
};

/**
 * True at most ONCE per OPEN episode — gate for the transport layer's durable
 * blocked-send audit row + warn report. Without this, a sweep of N suppressed
 * non-critical emails writes N audit rows + N reports; with it, exactly 1 per
 * OPEN episode (same once-per-incident discipline as the OPEN transition and the
 * daily-limit trip log). Re-armed when the circuit next reads CLOSED
 * (logStateTransition). The email is still suppressed on every call — only the
 * logging is deduped, never the gating decision.
 */
export const shouldLogSuppressedSend = (): boolean => {
  if (breaker.suppressedSendLogged) {
    return false;
  }
  breaker.suppressedSendLogged = true;
  return true;
};

/**
 * Return deliverability snapshot for admin /health endpoint.
 * Does NOT expose individual email addresses — only aggregate stats.
 */
export const getEmailDeliverabilityInfo = (): EmailDeliverabilityInfo => {
  if (!breaker.cache) {
    return {
      bounce_rate_pct: null,
      circuit_state: 'CLOSED',
      last_check_at: null,
      message: 'No data yet — first poll pending.',
      daily_limit: getMailgunDailyLimitInfo(),
    };
  }

  return {
    bounce_rate_pct: Number(breaker.cache.bounce_rate_pct.toFixed(2)),
    circuit_state: breaker.cache.state,
    last_check_at: breaker.cache.polled_at.toISOString(),
    message: breaker.cache.message,
    daily_limit: getMailgunDailyLimitInfo(),
  };
};
