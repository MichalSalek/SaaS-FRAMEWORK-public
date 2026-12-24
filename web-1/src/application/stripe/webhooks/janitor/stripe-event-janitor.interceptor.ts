/**
 * STRIPE EVENT JANITOR JOB
 *
 * Due every minute while the database is awake. Sweeps StripeEvent rows where processed=false
 * AND not dead-lettered AND created_at older than STRIPE_EVENT_JANITOR_STALE_MINUTES, and retries
 * each one with the same atomic transaction the hot path uses.
 *
 * DECISION: 60 s interval, as tight as the e-mail outbox: users waiting for a paid plan after a
 * webhook hiccup expect recovery within a minute, and Stripe's own redelivery is ~5 min apart. The
 * job does NOT wake a sleeping database (wakesOnTick: false): at zero traffic nobody is waiting on a
 * plan, Stripe keeps redelivering for 3 days, and the job runs in the next tick round of a waking
 * job (see scheduler.policy.ts). The lease gives one run per interval across processes.
 * If a body outlives its lease, sweepUnprocessedStripeEvents still claims each event
 * by its retry_count to prevent duplicate retries.
 */

import { TIME } from '@kernel/application/constants.config';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { defineScheduledJob } from '@app/scheduler/scheduled-job';
import { sweepUnprocessedStripeEvents } from './stripe-event-janitor.operations';

export const stripeEventJanitorJob = defineScheduledJob({
  name: 'stripe-event-janitor',
  wakesOnTick: false,
  intervalMs: TIME.MS_PER_MINUTE,
  run: async () => {
    const result = await sweepUnprocessedStripeEvents();

    if (result.scanned > 0) {
      reportIssueBackend({
        namespace: 'stripeEventJanitorInterceptor',
        message: `Janitor sweep complete: ${result.succeeded}/${result.retried} retries succeeded, ${result.deadLettered} dead-lettered`,
        payload: result,
        mode: result.failed > 0 || result.deadLettered > 0 ? 'warn' : 'info',
      });
    }
  },
});
