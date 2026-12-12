import { lockSessionActivityContext } from '../session-activity.lock';
import { writeSessionActivity } from '../session-activity.write';
/**
 * SessionContainer ADD-UPLOAD operation
 *
 * The client attaches one of her OWN photos (e.g. a Pinterest screenshot) to her inspiration session. The browser has
 * already uploaded the file straight to the cloud; this operation receives only the resulting `asset_url`. Own file next
 * to add-photo for the same reason (ESLint max-lines) and because it is a different row type: uploads never enter
 * SessionContainerPhoto, so insights, duplicate and the stylist gallery cannot see them.
 */

import { DB_CLIENT } from '@app/db/db.client';
import { extractPublicIdFromUrl } from '@app/cloudinary/cloudinary-url.utils';
import { findForeignAssetOwner } from '@domain/_shared/guards/cloudinary-asset.guard';
import { isCloudinaryWriteAssetUrl } from '@kernel/policies/validation/validation.utils';
import { SESSION_CONTAINER_CONFIG } from '@kernel/domain/session-container/session-container.config';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';
import type { SessionContainerDetailDTO } from '@kernel/models/session-container/session-container.dto';
import type { OperationResult } from '@kernel/application/result.types';
import { failure } from '@kernel/application/result.types';
import type {
  SessionContainerInvalidStateError,
  SessionContainerNotAuthorizedError,
  SessionContainerNotFoundError,
  SessionContainerUploadInvalidAssetError,
  SessionContainerUploadLimitError,
} from '@kernel/domain/session-container/session-container-errors.types';
import type { DatabaseError } from '@kernel/application/common-errors.types';
import { databaseFailure } from '@app/errors/error-result.helpers';
import {
  toDtoLifecycleState,
  isClosedOrExpired,
  isPastTtl,
} from './session-container-shared.operations';
import { loadSessionDetail_IO } from './session-container-queries.operations';
import { isConcurrencyConflict } from './session-container-concurrency.helper';

/** The session was closed/expired (or vanished) between the pre-flight read and the row lock. */
class SessionClosedInTxError extends Error {
  constructor(
    readonly freshState: ReturnType<typeof toDtoLifecycleState> | null
  ) {
    super('__SESSION_CLOSED_IN_TX__');
  }
}

/** The count read under the row lock is already at the limit; the transaction writes nothing. */
class UploadLimitInTxError extends Error {
  constructor(readonly currentCount: number) {
    super('__UPLOAD_LIMIT_IN_TX__');
  }
}

// Deadlock / serialization retries only. Positions need none: the row lock serializes writers.
const MAX_RETRIES = 5;

export const addUploadToSessionContainer_IO = async ({
  client_user_id,
  client_account_id,
  session_id,
  asset_url,
  width,
  height,
}: {
  client_user_id: string;
  client_account_id: string;
  session_id: string;
  asset_url: string;
  width?: number | undefined;
  height?: number | undefined;
}): Promise<
  OperationResult<
    SessionContainerDetailDTO,
    | SessionContainerNotFoundError
    | SessionContainerNotAuthorizedError
    | SessionContainerInvalidStateError
    | SessionContainerUploadInvalidAssetError
    | SessionContainerUploadLimitError
    | DatabaseError
  >
> => {
  let session;
  try {
    session = await DB_CLIENT.use.sessionContainer.findUnique({
      where: { id: session_id },
      select: {
        client_account_id: true,
        lifecycle_state: true,
        expires_at: true,
      },
    });
  } catch (error) {
    return databaseFailure('addUploadToSessionContainer:fetch', error);
  }

  if (!session) {
    return failure({
      type: 'SESSION_CONTAINER_NOT_FOUND',
      sessionId: session_id,
    });
  }

  // Same answers as add-photo for a missing and for a foreign session.
  if (session.client_account_id !== client_account_id) {
    return failure({
      type: 'SESSION_CONTAINER_NOT_AUTHORIZED',
      sessionId: session_id,
      userId: client_user_id,
    });
  }

  // Same lifecycle and TTL rule as add-photo (an unswept expired session is already terminal).
  const currentState = toDtoLifecycleState(session.lifecycle_state);
  if (isClosedOrExpired(currentState) || isPastTtl(session.expires_at)) {
    return failure({
      type: 'SESSION_CONTAINER_INVALID_STATE',
      sessionId: session_id,
      currentState,
      attemptedAction: 'ADD_UPLOAD',
    });
  }

  // DECISION: `asset_url` comes FROM THE BROWSER (unsigned upload straight to the cloud), so three checks run before any
  // write, the same chain as the gallery/visit/avatar surfaces:
  //   1. our write cloud (isCloudinaryWriteAssetUrl, the policy the contract schema applies too; the backend's
  //      CLOUDINARY_CLOUD_NAME is empty in production, so isUrlFromCloud on it would refuse every real upload);
  //   2. a derivable public_id, the key later used to delete the file;
  //   3. the ownership gate: the file must not be held by another account (gallery, visit, avatar, logo, or another
  //      user's session upload), otherwise removing "her" photo would delete someone else's file.
  // There is NO folder rule: the browser chooses the folder on an unsigned upload, so a prefix proves nothing.
  const invalidAsset = (
    reason: SessionContainerUploadInvalidAssetError['reason']
  ) =>
    failure({
      type: 'SESSION_CONTAINER_UPLOAD_INVALID_ASSET' as const,
      sessionId: session_id,
      reason,
    });
  if (!isCloudinaryWriteAssetUrl(asset_url)) {
    return invalidAsset('FOREIGN_CLOUD');
  }
  const publicId = extractPublicIdFromUrl(asset_url);
  if (publicId === null) {
    return invalidAsset('UNRECOGNIZED_URL');
  }
  try {
    const ownership = await findForeignAssetOwner(asset_url, {
      userId: client_user_id,
    });
    if (ownership !== 'OWN') {
      return invalidAsset(
        ownership === 'FOREIGN' ? 'FOREIGN_OWNER' : 'UNRECOGNIZED_URL'
      );
    }
  } catch (error) {
    return databaseFailure('addUploadToSessionContainer:ownership', error);
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const backoffMs = Math.floor(Math.random() * (15 * attempt) + 5);
      await new Promise<void>(resolve => setTimeout(resolve, backoffMs));
    }
    try {
      await DB_CLIENT.use.$transaction(async tx => {
        // DECISION: the per-session row lock is FIRST in the TX (same as add-photo / remove-photo). It serializes
        // concurrent add-upload calls, so the count below is a committed count and the limit cannot be overshot by
        // parallel requests, and max(position)+1 needs no retry.
        const activity = await lockSessionActivityContext(tx, session_id);
        if (!activity?.session) {
          throw new SessionClosedInTxError(null);
        }

        // Re-read state and TTL under the lock: a close/expiry may have landed after the pre-flight read.
        const freshSession = await tx.sessionContainer.findUnique({
          where: { id: session_id },
          select: { lifecycle_state: true, expires_at: true },
        });
        if (!freshSession) {
          throw new SessionClosedInTxError(null);
        }
        const freshState = toDtoLifecycleState(freshSession.lifecycle_state);
        if (
          isClosedOrExpired(freshState) ||
          isPastTtl(freshSession.expires_at)
        ) {
          throw new SessionClosedInTxError(freshState);
        }

        // Idempotent: the same file (matched by public_id, so a URL spelling variant counts) already in this session
        // is a success that writes nothing, also when the session sits at the limit.
        const existing = await tx.sessionContainerUpload.findFirst({
          where: { session_id, public_id: publicId },
          select: { id: true },
        });
        if (existing) {
          return;
        }

        const [count, last] = await Promise.all([
          tx.sessionContainerUpload.count({ where: { session_id } }),
          tx.sessionContainerUpload.findFirst({
            where: { session_id },
            orderBy: { position: 'desc' },
            select: { position: true },
          }),
        ]);
        if (
          count >= SESSION_CONTAINER_CONFIG.SESSION_CONTAINER_MAX_CLIENT_UPLOADS
        ) {
          throw new UploadLimitInTxError(count);
        }

        await tx.sessionContainerUpload.create({
          data: {
            session_id,
            uploaded_by_user_id: client_user_id,
            asset_url,
            public_id: publicId,
            width: width ?? null,
            height: height ?? null,
            position: (last?.position ?? -1) + 1,
          },
        });

        // DECISION: the first item promotes DRAFT -> READY like add-photo, so a session holding only her own upload is
        // shareable. Unlike add-photo there is NO stylist lock-in: an upload has no gallery owner to lock in. A
        // session with a stylist keeps her; a stylist-less one stays stylist-less, and share then answers
        // SESSION_CONTAINER_EMPTY (nobody to share with) until a gallery photo locks one in, as before.
        if (freshState === SessionContainerLifecycleStateValue.DRAFT) {
          await tx.sessionContainer.update({
            where: { id: session_id },
            data: {
              lifecycle_state: SessionContainerLifecycleStateValue.READY,
            },
          });
        }

        // The stylist sees the change like a new gallery photo (the write is a no-op before acceptance).
        if (activity.activePairId) {
          await writeSessionActivity(tx, {
            sessionId: session_id,
            pairId: activity.activePairId,
            kind: 'SESSION_CHANGED',
            changeScope: 'PHOTOS',
            activityAt: activity.activityAt,
          });
        }
      });

      return await loadSessionDetail_IO(session_id);
    } catch (error) {
      lastError = error;
      if (error instanceof SessionClosedInTxError) {
        return failure({
          type: 'SESSION_CONTAINER_INVALID_STATE',
          sessionId: session_id,
          currentState: error.freshState ?? currentState,
          attemptedAction: 'ADD_UPLOAD',
        });
      }
      if (error instanceof UploadLimitInTxError) {
        return failure({
          type: 'SESSION_CONTAINER_UPLOAD_LIMIT',
          sessionId: session_id,
          currentCount: error.currentCount,
          limit: SESSION_CONTAINER_CONFIG.SESSION_CONTAINER_MAX_CLIENT_UPLOADS,
        });
      }
      if (isConcurrencyConflict(error)) {
        continue;
      }
      return databaseFailure('addUploadToSessionContainer:transaction', error);
    }
  }

  return databaseFailure(
    'addUploadToSessionContainer:transaction:max-retries-exceeded',
    lastError
  );
};
