import { defineEndpoint } from '@app/http/define-endpoint';
import { mapErrorToResponse } from '@app/http/error-mapper';
import { requireClientAccount } from '@domain/_shared/guards/account-guards';
import { getStylistFavoriteIds_IO } from '@domain/favorites/operations/favorite-stylist-ids.query';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { FAVORITE_CONTRACTS } from '@kernel/domain/favorites/favorite.contracts';

export default defineEndpoint(
  FAVORITE_CONTRACTS.FAVORITE_GET_STYLIST_RECORD_IDS,
  {
    handle: async ({ input, ctx, res, ok }) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const { currentUser } = requireAuthenticatedContext(ctx);
      const account = requireClientAccount(currentUser);
      if (!account.success) {
        return mapErrorToResponse(res, account.error);
      }
      const result = await getStylistFavoriteIds_IO(currentUser.id, input);
      if (!result.success) {
        return mapErrorToResponse(res, result.error);
      }
      ok(result.data, APP_EVENTS.INFO.FAVORITE.FAVORITE_RECORDS_FETCHED);
    },
  }
);
