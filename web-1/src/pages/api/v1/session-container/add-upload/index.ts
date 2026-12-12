import { kickSessionActivityOutbox } from '@domain/session-container/session-activity.outbox';
import { defineEndpoint } from '@app/http/define-endpoint';
import { respondOnError } from '@app/http/error-mapper';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { requireClientAccount } from '@domain/_shared/guards/account-guards';
import { addUploadToSessionContainer_IO } from '@domain/session-container/operations/session-container.operations';
import { requireAuthenticatedContext } from '@domain/user/user.types';
import { SESSION_CONTAINER_CONTRACTS } from '@kernel/domain/session-container/session-container.contracts';

export default defineEndpoint(
  SESSION_CONTAINER_CONTRACTS.SESSION_CONTAINER_ADD_UPLOAD,
  {
    handle: async ({ input, ctx, res, created, audit }) => {
      const { currentUser } = requireAuthenticatedContext(ctx);
      const clientAccountResult = requireClientAccount(currentUser);
      if (respondOnError(res, clientAccountResult)) {
        return;
      }

      const result = await addUploadToSessionContainer_IO({
        client_user_id: currentUser.id,
        client_account_id: clientAccountResult.data.client_account_id,
        session_id: input.session_id,
        asset_url: input.asset_url,
        width: input.width,
        height: input.height,
      });
      if (respondOnError(res, result)) {
        return;
      }

      audit(APP_EVENTS.INFO.SESSION_CONTAINER.SESSION_CONTAINER_UPLOAD_ADDED, {
        user: currentUser,
        requestBody: input,
      });
      // 201 Created, like add-photo: the dominant case inserts a row, and re-adding the same file is a silent no-op
      // that still answers 201. Do NOT flip to 200.
      kickSessionActivityOutbox(input.session_id);
      created(
        { session: result.data },
        APP_EVENTS.INFO.SESSION_CONTAINER.SESSION_CONTAINER_UPLOAD_ADDED
      );
    },
  }
);
