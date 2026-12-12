import { defineEndpoint } from '@app/http/define-endpoint';
import { respondOnError } from '@app/http/error-mapper';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { closeSessionContainer_IO } from '@domain/session-container/operations/session-container.operations';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { SESSION_CONTAINER_CONTRACTS } from '@kernel/domain/session-container/session-container.contracts';

export default defineEndpoint(
  SESSION_CONTAINER_CONTRACTS.SESSION_CONTAINER_CLOSE,
  {
    handle: async ({ input, ctx, res, ok, audit }) => {
      const { currentUser } = requireAuthenticatedContext(ctx);
      const result = await closeSessionContainer_IO({
        client_account_id: currentUser.client_account?.client_account_id,
        stylist_account_id: currentUser.stylist_account?.account_id,
        session_id: input.session_id,
        user_id: currentUser.id,
      });
      if (respondOnError(res, result)) {
        return;
      }

      audit(APP_EVENTS.INFO.SESSION_CONTAINER.SESSION_CONTAINER_CLOSED, {
        user: currentUser,
        requestBody: input,
      });

      // The SESSION_CONTAINER_CLOSED bus event is emitted by closeSessionContainer_IO.

      ok(
        { session: result.data },
        APP_EVENTS.INFO.SESSION_CONTAINER.SESSION_CONTAINER_CLOSED
      );
    },
  }
);
