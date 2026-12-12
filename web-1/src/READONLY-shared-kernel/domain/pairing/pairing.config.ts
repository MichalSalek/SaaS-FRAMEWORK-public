/**
 * Client list recency (owner, "Dawno nie była").
 * DECISION: the last visit comes only from the paid visit history (Free Demo sees it locked, Pro its
 * 90-day window). A client whose latest visit is older than LONG_ABSENCE_DAYS gets a calm "has not been
 * here for a while" mark; six weeks is about two missed visits at the usual 3-4 week nail cycle.
 */
export const CLIENT_RECENCY_POLICY = Object.freeze({
  LONG_ABSENCE_DAYS: 42,
});
