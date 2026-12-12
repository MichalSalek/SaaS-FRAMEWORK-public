import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import {
  DUNNING_AUTO_DOWNGRADE_DAY,
  EMAIL_LIFECYCLE_CONFIG,
} from '@kernel/domain/email/email-schedule.config';
import { TIME } from '@kernel/application/constants.config';
import {
  AccountStatusValue,
  EventLogTypeValue,
  PaymentStatusValue,
  SubscriptionStatusValue,
} from '@kernel/models/db_models.generated.dto';
import { DB_CLIENT } from '@app/db/db.client';
import { lockStylistAccount } from '@app/db/lock-rows';
import { updateAccountPlanStatus } from '@app/stripe/plan-status-update.operations';
import { recordAuditEvent_IO } from '@app/event-log/event-log-io.wrapper';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { runWithConcurrency } from '@app/utils/concurrency.utils';

const MS_PER_DAY = TIME.MS_PER_DAY;

/**
 * Check for and downgrade accounts that have been in payment limbo > 15 days.
 *
 * Strategy: Query accounts with IN_PROGRESS payment status, then check EventLog
 * for the earliest STRIPE_INVOICE_PAYMENT_FAILED event of the CURRENT dunning
 * cycle (fenced by the last STRIPE_INVOICE_PAYMENT_SUCCEEDED). If > 15 days ago,
 * downgrade.
 *
 * @returns Number of accounts downgraded
 */
export const checkAndDowngradeOverdueAccounts_IO =
  async (): Promise<number> => {
    const cutoffDate = new Date(
      Date.now() - DUNNING_AUTO_DOWNGRADE_DAY * MS_PER_DAY
    );

    // 1. Find accounts with IN_PROGRESS payment (means Stripe is still retrying)
    let overdueAccounts;
    try {
      overdueAccounts = await DB_CLIENT.use.stylistAccount.findMany({
        where: {
          payment_status: PaymentStatusValue.IN_PROGRESS,
          created_by_user: { is_active: true },
        },
        select: {
          account_id: true,
          pricing_plan: true,
          account_status: true,
          subscription_status: true,
          subscription_id: true,
          cancel_at_period_end: true,
          cancel_at: true,
          current_period_end: true,
          created_by_user_id: true,
        },
        // DECISION: orderBy current_period_end asc + the MAX_EMAILS_PER_SWEEP cap + a cap-hit warn,
        // as in winback/renewal/onboarding; without orderBy the LIMIT returns an arbitrary subset.
        // Overflow does not lose an account (IN_PROGRESS persists across sweeps), and asc serves the
        // longest-overdue accounts first.
        orderBy: { current_period_end: 'asc' },
        take: EMAIL_LIFECYCLE_CONFIG.MAX_EMAILS_PER_SWEEP, // Safety cap — batch limit
      });
    } catch (error) {
      reportIssueBackend({
        namespace: 'DUNNING_AUTO_DOWNGRADE_DB_ERROR',
        message: 'Failed to fetch overdue accounts',
        payload: error,
        mode: 'error',
      });
      return 0;
    }

    if (overdueAccounts.length === 0) {
      return 0;
    }

    if (
      overdueAccounts.length === EMAIL_LIFECYCLE_CONFIG.MAX_EMAILS_PER_SWEEP
    ) {
      reportIssueBackend({
        namespace: 'DUNNING_AUTO_DOWNGRADE_SWEEP_CAP_HIT',
        message: `Dunning auto-downgrade sweep hit the per-sweep cap (${EMAIL_LIFECYCLE_CONFIG.MAX_EMAILS_PER_SWEEP}); overdue accounts beyond the cap are deferred to the next sweep`,
        payload: {},
        mode: 'warn',
      });
    }

    const userIds = overdueAccounts.map(a => a.created_by_user_id);
    let lastSuccessGroups;
    try {
      lastSuccessGroups = await DB_CLIENT.use.eventLog.groupBy({
        by: ['created_by_user_id'],
        where: {
          event: APP_EVENTS.INFO.ACCOUNT.STRIPE_INVOICE_PAYMENT_SUCCEEDED,
          event_type: EventLogTypeValue.ACCOUNT,
          created_by_user_id: { in: userIds },
        },
        _max: { created_at: true },
      });
    } catch (error) {
      reportIssueBackend({
        namespace: 'DUNNING_AUTO_DOWNGRADE_DB_ERROR',
        message: 'Failed to fetch last-success fence events',
        payload: error,
        mode: 'error',
      });
      return 0;
    }

    const lastSuccessMap = new Map<string, Date>();
    for (const group of lastSuccessGroups) {
      if (group._max.created_at) {
        lastSuccessMap.set(group.created_by_user_id, group._max.created_at);
      }
    }

    // Per-user scope: only events belonging to the current dunning cycle.
    const currentCycleScope = userIds.map(uid => {
      const fence = lastSuccessMap.get(uid);
      return {
        created_by_user_id: uid,
        ...(fence ? { created_at: { gt: fence } } : {}),
      };
    });

    // 2b. Current-cycle events: earliest payment_failed (grace clock) + dedup.
    // The fence limits the fetch to the current cycle (Stripe Smart Retries,
    // about 8 failures per user per cycle) instead of the full history.
    // orderBy asc plus a cap drops the latest rows on overflow, so the per-user
    // minimum stays or that user misses this round (no downgrade).
    let failedEvents;
    let downgradeEvents;
    try {
      [failedEvents, downgradeEvents] = await Promise.all([
        DB_CLIENT.use.eventLog.findMany({
          where: {
            event: APP_EVENTS.INFO.ACCOUNT.STRIPE_INVOICE_PAYMENT_FAILED,
            event_type: EventLogTypeValue.ACCOUNT,
            OR: currentCycleScope,
          },
          select: { created_by_user_id: true, created_at: true },
          orderBy: { created_at: 'asc' },
          take: EMAIL_LIFECYCLE_CONFIG.MAX_EMAILS_PER_SWEEP * 20,
        }),
        DB_CLIENT.use.eventLog.groupBy({
          by: ['created_by_user_id'],
          where: {
            event: APP_EVENTS.INFO.EMAIL.EMAIL_DUNNING_AUTO_DOWNGRADE,
            event_type: EventLogTypeValue.EMAIL,
            OR: currentCycleScope,
          },
        }),
      ]);
    } catch (error) {
      reportIssueBackend({
        namespace: 'DUNNING_AUTO_DOWNGRADE_DB_ERROR',
        message: 'Failed to fetch event logs',
        payload: error,
        mode: 'error',
      });
      return 0;
    }

    // Build map: userId -> earliest payment_failed date (current cycle only)
    const earliestFailedMap = new Map<string, Date>();
    for (const event of failedEvents) {
      const previous = earliestFailedMap.get(event.created_by_user_id);
      if (!previous || event.created_at < previous) {
        earliestFailedMap.set(event.created_by_user_id, event.created_at);
      }
    }

    const alreadyDowngraded = new Set(
      downgradeEvents.map(e => e.created_by_user_id)
    );

    // 4. Process accounts with bounded concurrency (5 parallel).
    //    Worker MUST swallow errors so pool doesn't reject mid-batch.
    const downgradeResults = await runWithConcurrency(
      overdueAccounts,
      5,
      async account => {
        try {
          const userId = account.created_by_user_id;

          // Skip if already processed
          if (alreadyDowngraded.has(userId)) {
            return 0;
          }

          // Skip if no payment_failed event found
          const earliestFailed = earliestFailedMap.get(userId);
          if (!earliestFailed) {
            return 0;
          }

          // Skip if not yet past the cutoff
          if (earliestFailed > cutoffDate) {
            return 0;
          }

          // Downgrade to FREE
          // DECISION: a dunning downgrade lands on Free with ACTIVE status (not NOT_ACTIVE), so the
          // free account stays visible in discovery, consistent with subscription-deleted.handler.ts
          // and account creation. No data is deleted.
          // DECISION: the downgrade re-reads the account under its row lock. The list above is up
          // to a whole batch old; a payment that succeeds meanwhile (the webhook sets PAID) would
          // be overwritten with FREE, and nothing re-syncs it until Stripe's next event for the
          // account. The lock makes the check and the write one step against that webhook.
          // Test: web-1/src/domain/email/operations/dunning-downgrade.operation.test.ts
          const downgraded = await DB_CLIENT.use.$transaction(async tx => {
            await lockStylistAccount(tx, account.account_id);
            const current = await tx.stylistAccount.findUnique({
              where: { account_id: account.account_id },
              select: { payment_status: true, subscription_id: true },
            });
            if (
              current?.payment_status !== PaymentStatusValue.IN_PROGRESS ||
              current.subscription_id !== account.subscription_id
            ) {
              return false;
            }
            return updateAccountPlanStatus({
              accountId: account.account_id,
              pricingPlan: PricingPlanValue.FREE,
              paymentStatus: PaymentStatusValue.UNPAID,
              accountStatus: AccountStatusValue.ACTIVE,
              subscriptionStatus: SubscriptionStatusValue.CANCELED,
              subscriptionId: account.subscription_id,
              cancelAtPeriodEnd: false,
              cancelAt: null,
              currentPeriodEnd: null,
              oldPricingPlan: account.pricing_plan,
              source: 'stripe',
              createdByUserId: userId,
              tx,
            });
          });
          if (!downgraded) {
            return 0;
          }

          // EventLog for tracking
          await recordAuditEvent_IO({
            eventName: APP_EVENTS.INFO.EMAIL.EMAIL_DUNNING_AUTO_DOWNGRADE,
            user: { id: userId },
            responseBody: {
              accountId: account.account_id,
              previousPlan: account.pricing_plan,
              daysSinceFirstFailure: Math.floor(
                (Date.now() - earliestFailed.getTime()) / MS_PER_DAY
              ),
            },
          });

          reportIssueBackend({
            namespace: 'DUNNING_AUTO_DOWNGRADE',
            message: `Account ${account.account_id} auto-downgraded to FREE after ${DUNNING_AUTO_DOWNGRADE_DAY} days`,
            payload: { accountId: account.account_id, userId },
            mode: 'info',
          });

          return 1;
        } catch (error) {
          // Error isolation — one account failure doesn't block others
          reportIssueBackend({
            namespace: 'DUNNING_AUTO_DOWNGRADE_ERROR',
            message: `Failed to auto-downgrade account ${account.account_id}`,
            payload: error,
            mode: 'error',
          });
          return 0;
        }
      }
    );

    return downgradeResults.reduce<number>((sum, n) => sum + n, 0);
  };
