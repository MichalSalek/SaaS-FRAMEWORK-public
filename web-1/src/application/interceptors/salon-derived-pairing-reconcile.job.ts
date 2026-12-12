// DECISION: see web-1/src/application/scheduler/scheduled-jobs.registry.ts (what starts the periodic jobs).

/**
 * SALON-DERIVED PAIRING RECONCILE JOB (backstop)
 *
 * Due every 6 h. The Stripe handlers push `reconcileSalonDerivedPairings_IO` as an in-memory effect AFTER the
 * commit that takes a salon owner off Studio/Scale (subscription-lifecycle and subscription-deleted handlers).
 * A crash between that commit and the effect loses it, and nothing else would repeat it: salon-derived pairings
 * (`ClientStylistPair.salon_origin_account_id` set, status ACTIVE) would stay active for an owner who no longer
 * has a live salon. Reads already deny that access at once (`resolveSalonAccess_IO` re-checks
 * `canManageSalonProfile`), so this job only closes the stale rows, with the SAME operation the handlers use.
 *
 * Idempotent (ACTIVE derived rows only, idempotent revoke core); exclusion is the scheduler's JobLease.
 * `wakesOnTick: false`: not urgent (reads already deny access), so it never wakes a sleeping Neon database.
 */

import { TIME } from '@kernel/application/constants.config';
import { DB_CLIENT } from '@app/db/db.client';
import { defineScheduledJob } from '@app/scheduler/scheduled-job';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { canManageSalonProfile } from '@domain/salon-profile/salon-profile.policy';
import { reconcileSalonDerivedPairings_IO } from '@domain/pairing/salon-derived-cleanup.operations';

/** Salon origins read per page (distinct accounts, keyset by account id). */
const ORIGIN_PAGE_SIZE = 100;
/** Most accounts reconciled in one run; the rest is picked up by the next run (reconciled ones drop out). */
const MAX_ACCOUNTS_PER_RUN = 200;

export type SalonDerivedReconcileSummary = {
  scanned: number;
  reconciled: number;
  failed: number;
  /** The per-run cap stopped the scan; more accounts may be waiting for the next run. */
  capped: boolean;
};

// DECISION: "no longer salon-capable" is NOT re-derived here from a plan list. It is the negation of
// canManageSalonProfile, the exact predicate resolveSalonAccess_IO uses (plan limit, subscription status, payment,
// account status, expiry), so the backstop and the read path cannot disagree. A salon account row that is gone
// counts as not capable. The scan walks the distinct origins of ACTIVE derived rows (index
// [salon_origin_account_id, status]) page by page and evaluates the policy in code; origins that are still capable
// are skipped, so a healthy salon costs one row read per run and is never revoked from here.
export async function reconcileSalonlessDerivedPairings_IO(
  signal?: AbortSignal
): Promise<SalonDerivedReconcileSummary> {
  const summary: SalonDerivedReconcileSummary = {
    scanned: 0,
    reconciled: 0,
    failed: 0,
    capped: false,
  };
  let cursor: string | undefined;
  while (!signal?.aborted) {
    const origins = await DB_CLIENT.use.clientStylistPair.groupBy({
      by: ['salon_origin_account_id'],
      where: {
        status: 'ACTIVE',
        salon_origin_account_id: cursor ? { gt: cursor } : { not: null },
      },
      orderBy: { salon_origin_account_id: 'asc' },
      take: ORIGIN_PAGE_SIZE,
    });
    const originIds = origins.flatMap(row =>
      row.salon_origin_account_id ? [row.salon_origin_account_id] : []
    );
    if (originIds.length === 0) {
      break;
    }
    const accounts = await DB_CLIENT.use.stylistAccount.findMany({
      where: { account_id: { in: originIds } },
      select: {
        account_id: true,
        pricing_plan: true,
        subscription_status: true,
        payment_status: true,
        account_status: true,
        account_expiration_date: true,
      },
    });
    const capable = new Set(
      accounts.filter(canManageSalonProfile).map(a => a.account_id)
    );
    summary.scanned += originIds.length;

    for (const salonAccountId of originIds) {
      if (capable.has(salonAccountId)) {
        continue;
      }
      if (signal?.aborted) {
        return summary;
      }
      if (summary.reconciled + summary.failed >= MAX_ACCOUNTS_PER_RUN) {
        summary.capped = true;
        return summary;
      }
      try {
        await reconcileSalonDerivedPairings_IO({ salonAccountId });
        summary.reconciled += 1;
      } catch (error) {
        // One broken account must not starve the others; the run is failed at the end (see the job).
        summary.failed += 1;
        reportIssueBackend({
          namespace: 'salon-derived-reconcile-job',
          message: 'Salon-derived pairing reconcile failed for one account',
          payload: {
            salonAccountId,
            error: error instanceof Error ? error.message : String(error),
          },
          mode: 'error',
        });
      }
    }
    if (originIds.length < ORIGIN_PAGE_SIZE) {
      break;
    }
    cursor = originIds[originIds.length - 1];
  }
  return summary;
}

export const salonDerivedPairingReconcileJob = defineScheduledJob({
  name: 'salon-derived-pairing-reconcile',
  wakesOnTick: false,
  intervalMs: 6 * TIME.MS_PER_HOUR,
  run: async ({ signal }) => {
    const summary = await reconcileSalonlessDerivedPairings_IO(signal);
    if (summary.reconciled > 0 || summary.capped) {
      reportIssueBackend({
        namespace: 'salon-derived-reconcile-job',
        message: `Reconciled salon-derived pairings for ${summary.reconciled} account(s) without a live salon`,
        payload: { ...summary },
        mode: 'info',
      });
    }
    // A failed account must fail the run (retry after the scheduler's failure delay), never look completed.
    if (summary.failed > 0) {
      throw new Error(
        `salon-derived-pairing-reconcile: ${summary.failed} account(s) failed`
      );
    }
  },
});
