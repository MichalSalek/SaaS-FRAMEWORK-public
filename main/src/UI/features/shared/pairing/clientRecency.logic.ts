// UI/features/shared/pairing/clientRecency.logic.ts
// "Dawno nie była" (owner): how long ago a connected client was last at the stylist's,
// and the list order "longest away first". No React. The date comes only from the paid visit
// history (the server returns null on Free and outside the Pro window).

import { CLIENT_RECENCY_POLICY } from '@kernel/domain/pairing/pairing.config';
import type { AttentionPairLike } from './clientAttention.logic';

const DAY_MS = 86_400_000;

export type ClientListOrder = 'attention' | 'absence';

export interface RecencyPairLike extends AttentionPairLike {
  last_visit_at?: string | null;
  paired_at?: string | Date;
}

/** Whole days since the last visit; null when there is no date in the visible history. */
export function daysSinceVisit(
  lastVisitAt: string | null | undefined,
  now: Date
): number | null {
  if (!lastVisitAt) {
    return null;
  }
  const at = new Date(lastVisitAt).getTime();
  if (Number.isNaN(at)) {
    return null;
  }
  return Math.max(0, Math.floor((now.getTime() - at) / DAY_MS));
}

export function isLongAbsence(days: number | null): boolean {
  return days !== null && days > CLIENT_RECENCY_POLICY.LONG_ABSENCE_DAYS;
}

/**
 * "Ostatnia wizyta 3 tygodnie temu": days under two weeks, weeks under about two months, then
 * months. Intl does the grammar (Polish plural forms included).
 */
export function formatVisitAgo(days: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const text =
    days < 14
      ? rtf.format(-days, 'day')
      : days < 60
        ? rtf.format(-Math.floor(days / 7), 'week')
        : rtf.format(-Math.floor(days / 30), 'month');
  // A number keeps its unit on one line („3 miesiące”, „vor 3 Wochen”).
  return text.replace(/(\d) /g, '$1\u00a0');
}

/**
 * Pro sees visits of the last `windowDays` only. A live client connected before that window with no
 * visit inside it is known to be away longer than the window, so she is the longest away of all.
 * Null window (all history, or locked) never infers anything.
 */
export function noVisitWithinWindow(
  pair: RecencyPairLike,
  windowDays: number | null,
  now: Date
): boolean {
  if (
    windowDays === null ||
    pair.counterpart_inactive === true ||
    (pair.last_visit_at ?? null) !== null
  ) {
    return false;
  }
  const pairedAt =
    pair.paired_at !== undefined ? new Date(pair.paired_at).getTime() : NaN;
  return (
    !Number.isNaN(pairedAt) && (now.getTime() - pairedAt) / DAY_MS > windowDays
  );
}

/**
 * Longest away first: clients away longer than the Pro window lead, then the oldest last visit. A
 * client with no visit in the visible history otherwise goes after the dated ones (no date is not
 * proof of a long absence), inactive accounts last. Stable, so the API order (newest connection
 * first) holds among equals.
 */
export function orderPairsByAbsence<T extends RecencyPairLike>(
  pairs: readonly T[],
  windowDays: number | null = null,
  now: Date = new Date()
): T[] {
  const key = (pair: T): number => {
    if (pair.counterpart_inactive) {
      return Number.POSITIVE_INFINITY;
    }
    if (noVisitWithinWindow(pair, windowDays, now)) {
      return Number.MIN_SAFE_INTEGER;
    }
    const at = pair.last_visit_at
      ? new Date(pair.last_visit_at).getTime()
      : NaN;
    return Number.isNaN(at) ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...pairs].sort((a, b) => key(a) - key(b));
}
