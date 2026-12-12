import { mapErrorToResponse } from '@app/http/error-mapper';
import { defineEndpoint } from '@app/http/define-endpoint';
import { requireStylistAccount } from '@domain/_shared/guards/account-guards';
import { getRemovedClients_IO } from '@domain/pairing/operations/pairing-restore.operations';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { PAIRING_CONTRACTS } from '@kernel/domain/pairing/pairing.contracts';

// Clients the stylist removed or declined (REVOKED by her), for the "restore" section. No query fields.
export default defineEndpoint(PAIRING_CONTRACTS.PAIRING_GET_REMOVED_CLIENTS, {
  handle: async ({ ctx, res, ok }) => {
    const { currentUser } = requireAuthenticatedContext(ctx);
    const accountCheck = requireStylistAccount(currentUser);
    if (!accountCheck.success) {
      return mapErrorToResponse(res, accountCheck.error);
    }

    const result = await getRemovedClients_IO({
      stylist_account_id: accountCheck.data.account_id,
    });
    if (!result.success) {
      return mapErrorToResponse(res, result.error);
    }

    ok(
      {
        clients: result.data.clients.map(c => ({
          pair_id: c.pair_id,
          client_user_id: c.client_user_id,
          name: c.name,
          avatar_url: c.avatar_url,
          revoked_at: c.revoked_at ? c.revoked_at.toISOString() : null,
        })),
      },
      APP_EVENTS.INFO.PAIRING.REMOVED_CLIENTS_FETCHED
    );
  },
});
