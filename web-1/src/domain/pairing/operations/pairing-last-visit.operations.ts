import { DB_CLIENT } from '@app/db/db.client';
import { runWithConcurrency } from '@app/utils/concurrency.utils';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { clientPairAccessIsCurrent } from '@domain/pairing/pair-access-current';
import {
  type PricingPlan,
  PricingPlanValue,
} from '@kernel/domain/pricing/pricing.config';
import {
  getHistoryAccess,
  retentionCutoff,
} from '@domain/visit/operations/visit-common.operations';

export type StylistVisitHistoryView = {
  locked: boolean;
  retention_days: number | null;
};

/**
 * Newest visit per client for the stylist's client list, plus the history gate the UI explains.
 * The list itself must not fail on this extra read: without it rows show the connection date.
 */
export async function getLastVisitsForClients_IO(input: {
  stylistAccountId: string;
  /** Live pairs of the page; salon-derived ones count only while salon access holds. */
  pairs: { client_user_id: string; salon_origin_account_id: string | null }[];
  plan: PricingPlan | undefined;
}): Promise<{
  lastVisitByClient: Map<string, Date | null>;
  visitHistory: StylistVisitHistoryView;
}> {
  // DECISION: "last visit" reads the same gate as the client card (owner: paid history
  // only). Free gets nothing and `locked`; Pro gets the newest visit inside its retention window, so
  // the list never reveals history the card would hide. One grouped query per page (index
  // [stylist_account_id, client_user_id, visit_date desc]).
  const historyAccess = getHistoryAccess(input.plan ?? PricingPlanValue.FREE);
  const cutoff = historyAccess.canViewHistory
    ? retentionCutoff(historyAccess.retentionDays)
    : null;
  // The client card refuses a salon-derived pair without current salon access
  // (clientPairAccessIsCurrent), so the list must not show its visits either.
  const clientUserIds = historyAccess.canViewHistory
    ? // Two at a time: a page of salon-derived pairs must not take the whole pool at once.
      (
        await runWithConcurrency(input.pairs, 2, async pair =>
          (await clientPairAccessIsCurrent(
            pair,
            pair.client_user_id,
            input.stylistAccountId
          ))
            ? pair.client_user_id
            : null
        )
      ).filter((id): id is string => id !== null)
    : [];
  const lastVisits =
    clientUserIds.length > 0
      ? await DB_CLIENT.use.visitRecord
          .groupBy({
            by: ['client_user_id'],
            where: {
              stylist_account_id: input.stylistAccountId,
              client_user_id: { in: clientUserIds },
              ...(cutoff ? { visit_date: { gte: cutoff } } : {}),
            },
            _max: { visit_date: true },
          })
          .catch((error: unknown) => {
            reportIssueBackend({
              namespace: 'PAIRING_LAST_VISIT',
              message: 'Last visit dates unavailable; list served without them',
              payload: { error },
              mode: 'error',
            });
            return [];
          })
      : [];
  return {
    lastVisitByClient: new Map(
      lastVisits.map(row => [row.client_user_id, row._max.visit_date])
    ),
    visitHistory: {
      locked: !historyAccess.canViewHistory,
      retention_days:
        historyAccess.canViewHistory && historyAccess.retentionDays > 0
          ? historyAccess.retentionDays
          : null,
    },
  };
}
