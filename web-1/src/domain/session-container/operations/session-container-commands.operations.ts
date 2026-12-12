import { lockUserRow } from '@app/db/lock-rows';
/**
 * SessionContainer COMMAND operations (R8)
 *
 * Commands: create
 * (addPhoto is in session-container-add-photo.operation.ts;
 *  share + close + setNote are in session-container-lifecycle.operations.ts)
 */

import { DB_CLIENT } from '@app/db/db.client';
import { SESSION_CONTAINER_CONFIG } from '@kernel/domain/session-container/session-container.config';
import { isSharedSessionLimitReached } from '@kernel/domain/session-container/session-container.limit';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';
import type { SessionContainerDTO } from '@kernel/models/session-container/session-container.dto';
import type { OperationResult } from '@kernel/application/result.types';
import { success, failure } from '@kernel/application/result.types';
import type {
  SessionContainerMaxActiveExceededError,
  SessionContainerNotPairedError,
} from '@kernel/domain/session-container/session-container-errors.types';
import type { DatabaseError } from '@kernel/application/common-errors.types';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { isP2003 } from '@app/db/prisma-error';
import {
  mapSessionToDTO,
  findActivePairing,
  countSessionsTowardSharedLimit_IO,
  isSalonReachedStylist_IO,
} from './session-container-shared.operations';
import { isP2002 } from './session-container-concurrency.helper';

// ─── 1. CREATE ────────────────────────────────────────────────────────────

// DECISION: a draft WITHOUT a stylist has no pair index to make a repeat idempotent, so a
// double tap, or a repeat after the client gave up waiting while the first request still
// committed, left two identical empty drafts on the client's list. The same client, the same
// name and no stylist inside this window is the same request: the first draft is returned.
// Checked under the client's row lock, so parallel twins serialize and the second sees the
// first's row. Test: session-container-create.draft-dedup.test.ts
export const SESSION_DRAFT_DEDUP_WINDOW_MS = 10_000;

const NON_TERMINAL = {
  notIn: [
    SessionContainerLifecycleStateValue.CLOSED,
    SessionContainerLifecycleStateValue.EXPIRED,
  ],
};

export const createSessionContainer_IO = async ({
  client_user_id,
  client_account_id,
  stylist_account_id,
  name,
}: {
  client_user_id: string;
  client_account_id: string;
  stylist_account_id?: string | undefined;
  name?: string | undefined;
}): Promise<
  OperationResult<
    // `created: false`: an existing session was returned, nothing was written (no audit entry).
    { session: SessionContainerDTO; created: boolean },
    | SessionContainerNotPairedError
    | SessionContainerMaxActiveExceededError
    | DatabaseError
  >
> => {
  const limit = SESSION_CONTAINER_CONFIG.SESSION_MAX_ACTIVE_PER_CLIENT;

  // DECISION: bounded create-retry. There are two sources of P2002 on the partial-unique session_container_active_pair_uq:
  //   (a) the race winner is still LIVE -> return it idempotently (the client returns to the current session with this
  //       stylist; loyalty §5A.1 "1 session = 1 visit");
  //   (b) the winner reached a TERMINAL state (CLOSED/EXPIRED) in the micro-window between the index rejection and the
  //       re-fetch -> winner==null. That used to be a 500. The slot for a new pair is already FREE, so the create is RETRIED
  //       (the next iteration passes because no non-terminal session of this pair exists). Bounded to 3 attempts: an
  //       extremely rare race, and each iteration either returns a live winner or creates a new session.
  const MAX_CREATE_ATTEMPTS = 3;
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
    try {
      return await DB_CLIENT.use.$transaction(async tx => {
        // Salon-derived contacts exceed the direct pairing cap, so serialize the
        // per-client session quota explicitly instead of relying on pair count.
        await lockUserRow(tx, client_user_id);
        // DECISION: the pairing is read INSIDE the transaction, after the client's row lock. It used
        // to run before the transaction, so under load a revoke could commit during the wait for a
        // pool connection and the create still attached a new draft to the removed stylist. Not a
        // pair lock on purpose: a salon-reached stylist may have no pair row to lock, and share and
        // every later write re-check the pairing; a revoke committing between this read and the
        // insert leaves a draft nobody but the client sees.
        // Test: session-container-create.pairing-read.test.ts
        if (
          stylist_account_id &&
          !(await findActivePairing(client_user_id, stylist_account_id, tx))
        ) {
          return failure({
            type: 'SESSION_CONTAINER_NOT_PAIRED',
            clientUserId: client_user_id,
            stylistAccountId: stylist_account_id,
          });
        }
        // SC-2 pair invariant (DOMAIN_SSOT §3.2): at most one non-terminal session per pair; an
        // existing one is returned idempotently, with the partial-unique index
        // session_container_active_pair_uq as the hard backstop of the race (handled in catch).
        // Without a stylist the same lookup finds a twin draft inside the dedup window.
        const existing = await tx.sessionContainer.findFirst({
          where: stylist_account_id
            ? {
                client_account_id,
                stylist_account_id,
                lifecycle_state: NON_TERMINAL,
              }
            : {
                client_account_id,
                stylist_account_id: null,
                name: name ?? null,
                lifecycle_state: SessionContainerLifecycleStateValue.DRAFT,
                created_at: {
                  gte: new Date(Date.now() - SESSION_DRAFT_DEDUP_WINDOW_MS),
                },
              },
          orderBy: { created_at: 'desc' },
        });
        if (existing) {
          const [existingPhotoCount, existingUploadCount] = await Promise.all([
            tx.sessionContainerPhoto.count({
              where: { session_id: existing.id },
            }),
            tx.sessionContainerUpload.count({
              where: { session_id: existing.id },
            }),
          ]);
          return success({
            session: mapSessionToDTO(
              existing,
              existingPhotoCount,
              undefined,
              existingUploadCount
            ),
            created: false,
          });
        }

        // DECISION: the cap is PER CLIENT (not per stylist): it counts THIS client's live (SHARED/ACTIVE, unexpired) sessions
        // (DOMAIN_SSOT §3.2). A fresh record is a DRAFT (not counted in [SHARED,ACTIVE]); the full quota is enforced at SHARE,
        // and this count is a cheap early guard. Sessions with salon stylists are OUTSIDE the limit (rule: kernel
        // session-container.limit.ts), so a session with such a stylist is created even at the cap.
        const outsideLimit =
          stylist_account_id !== undefined &&
          (await isSalonReachedStylist_IO(
            tx,
            client_user_id,
            stylist_account_id
          ));
        if (!outsideLimit) {
          const activeCount = await countSessionsTowardSharedLimit_IO(
            tx,
            client_user_id,
            client_account_id
          );
          if (isSharedSessionLimitReached(activeCount)) {
            return failure({
              type: 'SESSION_CONTAINER_MAX_ACTIVE_EXCEEDED',
              clientAccountId: client_account_id,
              currentCount: activeCount,
              limit,
            });
          }
        }

        const created = await tx.sessionContainer.create({
          data: {
            client_account_id,
            stylist_account_id: stylist_account_id ?? null,
            name: name ?? null,
            lifecycle_state: SessionContainerLifecycleStateValue.DRAFT,
          },
        });

        return success({
          session: mapSessionToDTO(created, 0, undefined, 0),
          created: true,
        });
      });
    } catch (error) {
      lastError = error;
      // DECISION: P2002 is detected structurally (isP2002), not with instanceof (see
      // web-1/src/application/db/prisma-error.ts); otherwise a concurrent create for the same pair
      // fell to databaseFailure (500) instead of the idempotent winner (201).
      // A parallel create for the same (client, stylist) pair lost the race to the partial-unique index. Re-fetch the winner
      // and return it idempotently.
      if (stylist_account_id && isP2002(error)) {
        const winner = await DB_CLIENT.use.sessionContainer.findFirst({
          where: {
            client_account_id,
            stylist_account_id,
            lifecycle_state: NON_TERMINAL,
          },
        });
        if (winner) {
          const [winnerPhotoCount, winnerUploadCount] = await Promise.all([
            DB_CLIENT.use.sessionContainerPhoto.count({
              where: { session_id: winner.id },
            }),
            DB_CLIENT.use.sessionContainerUpload.count({
              where: { session_id: winner.id },
            }),
          ]);
          return success({
            session: mapSessionToDTO(
              winner,
              winnerPhotoCount,
              undefined,
              winnerUploadCount
            ),
            created: false,
          });
        }
        // winner==null: zwycieska sesja poszla do stanu terminalnego w mikro-oknie → slot
        // wolny → PONAWIAMY create (nastepna iteracja przejdzie czysto). NIE oddajemy 500.
        continue;
      }
      // DECISION: P2003 (FK) on create = the referenced stylist account vanished between the pairing check above and the
      // insert (an account purge racing the create). The pairing no longer holds, so this is the domain NOT_PAIRED verdict,
      // not a server fault; it used to escape as an opaque 500.
      if (stylist_account_id && isP2003(error)) {
        return failure({
          type: 'SESSION_CONTAINER_NOT_PAIRED',
          clientUserId: client_user_id,
          stylistAccountId: stylist_account_id,
        });
      }
      return databaseFailure('createSessionContainer', error);
    }
  }

  // Wyczerpano proby (skrajnie patologiczny wyscig terminal↔create). Honest last-resort.
  return databaseFailure(
    'createSessionContainer:max-attempts-exceeded',
    lastError
  );
};
