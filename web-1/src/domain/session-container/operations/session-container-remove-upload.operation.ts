import { lockSessionActivityContext } from '../session-activity.lock';
import { writeSessionActivity } from '../session-activity.write';
/**
 * SessionContainer REMOVE-UPLOAD operation
 *
 * The mirror of session-container-add-upload.operation.ts: the owning client takes one of her OWN photos back out of her
 * session while the session is still open, and the cloud file goes with it.
 */

import { DB_CLIENT } from '@app/db/db.client';
import { cleanupCloudinaryAsset } from '@domain/gallery/operations/gallery-cloudinary-cleanup';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';
import type { SessionContainerDetailDTO } from '@kernel/models/session-container/session-container.dto';
import type { OperationResult } from '@kernel/application/result.types';
import { failure } from '@kernel/application/result.types';
import type {
  SessionContainerNotAuthorizedError,
  SessionContainerNotFoundError,
  SessionContainerInvalidStateError,
} from '@kernel/domain/session-container/session-container-errors.types';
import type { DatabaseError } from '@kernel/application/common-errors.types';
import { databaseFailure } from '@app/errors/error-result.helpers';
import {
  toDtoLifecycleState,
  isClosedOrExpired,
  isPastTtl,
} from './session-container-shared.operations';
import { loadSessionDetail_IO } from './session-container-queries.operations';

type RemovalOutcome =
  | { closed: false; removedAssetUrl: string | null }
  | { closed: true; freshState: ReturnType<typeof toDtoLifecycleState> | null };

export const removeUploadFromSessionContainer_IO = async ({
  client_user_id,
  client_account_id,
  session_id,
  upload_id,
}: {
  client_user_id: string;
  client_account_id: string;
  session_id: string;
  upload_id: string;
}): Promise<
  OperationResult<
    SessionContainerDetailDTO,
    | SessionContainerNotFoundError
    | SessionContainerNotAuthorizedError
    | SessionContainerInvalidStateError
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
    return databaseFailure('removeUploadFromSessionContainer:fetch', error);
  }

  if (!session) {
    return failure({
      type: 'SESSION_CONTAINER_NOT_FOUND',
      sessionId: session_id,
    });
  }

  // Owner only, same answers as remove-photo. The stylist never writes the client's uploads.
  if (session.client_account_id !== client_account_id) {
    return failure({
      type: 'SESSION_CONTAINER_NOT_AUTHORIZED',
      sessionId: session_id,
      userId: client_user_id,
    });
  }

  // Same state and TTL guard as remove-photo: a terminal session is frozen in both directions (its uploads are
  // deleted with it when it ends).
  const currentState = toDtoLifecycleState(session.lifecycle_state);
  if (isClosedOrExpired(currentState) || isPastTtl(session.expires_at)) {
    return failure({
      type: 'SESSION_CONTAINER_INVALID_STATE',
      sessionId: session_id,
      currentState,
      attemptedAction: 'REMOVE_UPLOAD',
    });
  }

  let outcome: RemovalOutcome;
  try {
    outcome = await DB_CLIENT.use.$transaction(
      async (tx): Promise<RemovalOutcome> => {
        // The same per-session row lock as add-upload, FIRST in the TX: a removal cannot interleave with an add that
        // is counting toward the limit.
        const activity = await lockSessionActivityContext(tx, session_id);
        if (!activity?.session) {
          return { closed: true, freshState: null };
        }
        const freshSession = await tx.sessionContainer.findUnique({
          where: { id: session_id },
          select: { lifecycle_state: true, expires_at: true },
        });
        if (!freshSession) {
          return { closed: true, freshState: null };
        }
        const freshState = toDtoLifecycleState(freshSession.lifecycle_state);
        if (
          isClosedOrExpired(freshState) ||
          isPastTtl(freshSession.expires_at)
        ) {
          return { closed: true, freshState };
        }

        // Idempotent: scoped to this session, so an id of another session's upload deletes nothing. A missing row is
        // a success. The remaining uploads keep their `position` (a gap is deliberate, readers only ORDER by it and
        // add-upload appends at max+1).
        const target = await tx.sessionContainerUpload.findFirst({
          where: { id: upload_id, session_id },
          select: { id: true, asset_url: true },
        });
        if (!target) {
          return { closed: false, removedAssetUrl: null };
        }
        await tx.sessionContainerUpload.delete({ where: { id: target.id } });

        // The inverse of add-upload's DRAFT -> READY: demote only when BOTH her uploads and the gallery photos are
        // gone (under the same session lock, so the counts are committed state). SHARED / ACTIVE keep their state.
        if (freshState === SessionContainerLifecycleStateValue.READY) {
          const [photos, uploads] = await Promise.all([
            tx.sessionContainerPhoto.count({ where: { session_id } }),
            tx.sessionContainerUpload.count({ where: { session_id } }),
          ]);
          if (photos + uploads === 0) {
            await tx.sessionContainer.update({
              where: { id: session_id },
              data: {
                lifecycle_state: SessionContainerLifecycleStateValue.DRAFT,
              },
            });
          }
        }

        if (activity.activePairId) {
          await writeSessionActivity(tx, {
            sessionId: session_id,
            pairId: activity.activePairId,
            kind: 'SESSION_CHANGED',
            changeScope: 'PHOTOS',
            activityAt: activity.activityAt,
          });
        }
        return { closed: false, removedAssetUrl: target.asset_url };
      }
    );
  } catch (error) {
    return databaseFailure(
      'removeUploadFromSessionContainer:transaction',
      error
    );
  }

  if (outcome.closed) {
    return failure({
      type: 'SESSION_CONTAINER_INVALID_STATE',
      sessionId: session_id,
      currentState: outcome.freshState ?? currentState,
      attemptedAction: 'REMOVE_UPLOAD',
    });
  }

  // DECISION: the cloud file is deleted AFTER the commit and best-effort (the backend's cloud credentials are empty
  // in production, so this is dormant there and only the row goes). The sink re-checks that no other row still
  // references the file, so a failed or skipped delete never affects the response.
  if (outcome.removedAssetUrl !== null) {
    cleanupCloudinaryAsset(outcome.removedAssetUrl);
  }

  return await loadSessionDetail_IO(session_id);
};
