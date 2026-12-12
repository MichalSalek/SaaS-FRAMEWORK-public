import { getEffectivePricingPlan } from '@kernel/domain/pricing/effective-plan';
import { redactAuditPayload } from '@app/event-log/event-log-io.wrapper';
import { mapErrorToResponse } from '@app/http/error-mapper';
import { defineEndpoint } from '@app/http/define-endpoint';
import { requireStylistAccount } from '@domain/_shared/guards/account-guards';
import { restoreRemovedClient_IO } from '@domain/pairing/operations/pairing-restore.operations';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { PAIRING_CONTRACTS } from '@kernel/domain/pairing/pairing.contracts';

// The stylist brings back a client she removed or declined (REVOKED to ACTIVE, under both caps).
// The client is not notified.
export default defineEndpoint(PAIRING_CONTRACTS.PAIRING_CLIENT_RESTORE, {
  handle: async ({ input, ctx, res, ok, audit }) => {
    const { currentUser } = requireAuthenticatedContext(ctx);
    const accountCheck = requireStylistAccount(currentUser);
    if (!accountCheck.success) {
      return mapErrorToResponse(res, accountCheck.error);
    }

    const result = await restoreRemovedClient_IO({
      stylist_account_id: accountCheck.data.account_id,
      stylist_user_id: currentUser.id,
      stylist_pricing_plan: getEffectivePricingPlan(accountCheck.data),
      pair_id: input.pair_id,
    });
    if (!result.success) {
      return mapErrorToResponse(res, result.error);
    }

    audit(APP_EVENTS.INFO.PAIRING.PAIRING_CLIENT_RESTORED, {
      user: currentUser,
      requestBody: redactAuditPayload(input, ['pair_id']),
    });

    ok({ success: true }, APP_EVENTS.INFO.PAIRING.PAIRING_CLIENT_RESTORED);
  },
});
