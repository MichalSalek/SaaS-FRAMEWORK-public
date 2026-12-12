import { confirmLifecycleConnection } from '@domain/email/lifecycle-connection.receipt';
import { ACTIVE_PAIR_FOR_CAP } from '@domain/pairing/pairing-cap.predicates';
import { getPlanConfig } from '@app/pricing/plan-config.cache';
import { resolvePersonAvatarUrl } from '@kernel/domain/user/avatar.policy';
import {
  PRICING_POLICY,
  narrowPricingPlan,
} from '@kernel/policies/pricing.policy';
import type { PricingPlan } from '@kernel/domain/pricing/pricing.config';
import {
  type OperationResult,
  success,
  failure,
} from '@kernel/application/result.types';
import type {
  PairingLimitReachedError,
  PairingTooManyActiveSessionsError,
  PairRequestNotFoundError,
} from '@kernel/domain/pairing/pairing-errors.types';
import type { DatabaseError } from '@kernel/application/common-errors.types';
import {
  AccountTypeValue,
  PairingStatusValue,
} from '@kernel/models/db_models.generated.dto';
import { DB_CLIENT } from '@app/db/db.client';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { isSerializationConflict } from '@app/db/serialization-conflict';
import { withWriteTx } from '@app/db/with-write-tx';
import { PairingLimitExceededRollback } from './pairing-rollback.helper';

const REMOVED_CLIENTS_TAKE = 50;

/**
 * Clients whose pair the stylist herself ended (removed from her list or declined), newest first.
 * Exposes the name and avatar only: the stylist's private notes about the client stay out of this list.
 */
export const getRemovedClients_IO = async ({
  stylist_account_id,
}: {
  stylist_account_id: string;
}): Promise<
  OperationResult<
    {
      clients: Array<{
        pair_id: string;
        client_user_id: string;
        name: string;
        avatar_url: string | null;
        revoked_at: Date | null;
      }>;
    },
    DatabaseError
  >
> => {
  try {
    const rows = await DB_CLIENT.use.clientStylistPair.findMany({
      where: {
        stylist_account_id,
        status: PairingStatusValue.REVOKED,
        revoked_by: AccountTypeValue.STYLIST,
        client_user: { is_active: true },
      },
      select: {
        id: true,
        client_user_id: true,
        revoked_at: true,
        client_user: { select: { name: true, image: true, avatar_url: true } },
      },
      orderBy: [{ revoked_at: 'desc' }, { id: 'desc' }],
      take: REMOVED_CLIENTS_TAKE,
    });
    return success({
      clients: rows.map(r => ({
        pair_id: r.id,
        client_user_id: r.client_user_id,
        name: r.client_user.name,
        avatar_url: resolvePersonAvatarUrl(r.client_user),
        revoked_at: r.revoked_at,
      })),
    });
  } catch (error) {
    return databaseFailure('getRemovedClients_IO', error);
  }
};

/**
 * The stylist brings back a client she removed or declined: REVOKED (revoked_by STYLIST) -> ACTIVE under both
 * caps, as in the ACCEPT branch of respondPairRequest_IO.
 *
 * DECISION: only revoked_by=STYLIST rows come back. A client who ended the pair herself decided to leave, and
 * the stylist must not be able to overrule that. Both caps are re-checked because the slot may have been taken
 * since the removal, on either side. The client gets no notification: it would reveal she was removed, and
 * the request path stays masked (createPairRequest_IO). Likes lost at removal do not return.
 */
export const restoreRemovedClient_IO = async ({
  stylist_account_id,
  stylist_user_id,
  stylist_pricing_plan,
  pair_id,
}: {
  stylist_account_id: string;
  stylist_user_id: string;
  stylist_pricing_plan: PricingPlan;
  pair_id: string;
}): Promise<
  OperationResult<
    { success: true; client_user_id: string },
    | PairRequestNotFoundError
    | PairingLimitReachedError
    | PairingTooManyActiveSessionsError
    | DatabaseError
  >
> => {
  try {
    const planConfig = await getPlanConfig(stylist_pricing_plan);

    // DECISION: withWriteTx re-runs the callback on 40001/40P01; everything here is database-only.
    return await withWriteTx(
      async tx => {
        // Ownership + state in ONE condition (anti-oracle): a foreign pair, a missing row, a pair in
        // another state and one the client ended are the same NOT_FOUND. A dead client collapses into it too.
        const pair = await tx.clientStylistPair.findFirst({
          where: {
            id: pair_id,
            stylist_account_id,
            status: PairingStatusValue.REVOKED,
            revoked_by: AccountTypeValue.STYLIST,
            client_user: { is_active: true },
          },
          select: { id: true, client_user_id: true },
        });
        if (!pair) {
          return failure({ type: 'PAIR_REQUEST_NOT_FOUND', pairId: pair_id });
        }

        const clientPairingsCount = await tx.clientStylistPair.count({
          where: {
            client_user_id: pair.client_user_id,
            ...ACTIVE_PAIR_FOR_CAP,
          },
        });
        if (!PRICING_POLICY.utils.canPairStylist(clientPairingsCount)) {
          return failure({
            type: 'PAIRING_LIMIT_REACHED',
            currentCount: clientPairingsCount,
            limit: PRICING_POLICY.PLATFORM_LIMITS.MAX_PAIRED_STYLISTS,
            planType: 'PLATFORM',
          });
        }

        const stylistPairsCount = await tx.clientStylistPair.count({
          where: {
            stylist_account_id,
            ...ACTIVE_PAIR_FOR_CAP,
          },
        });
        if (
          !PRICING_POLICY.utils.canPairClient(planConfig, stylistPairsCount)
        ) {
          return failure({
            type: 'PAIRING_LIMIT_REACHED',
            currentCount: stylistPairsCount,
            limit: planConfig.max_paired_clients,
            planType: narrowPricingPlan(stylist_pricing_plan),
          });
        }

        // Atomic guard: the WHERE repeats every predicate, so a concurrent restore, revoke or claim that
        // won the race leaves count 0 and the loser gets NOT_FOUND instead of a double activation.
        // The private notes and the messages stay as they were. salon_origin_account_id is cleared as in
        // ACCEPT: the restored pair is a direct one, so it takes the plan slot the cap check above granted.
        const updated = await tx.clientStylistPair.updateMany({
          where: {
            id: pair.id,
            stylist_account_id,
            status: PairingStatusValue.REVOKED,
            revoked_by: AccountTypeValue.STYLIST,
            client_user: { is_active: true },
          },
          data: {
            status: PairingStatusValue.ACTIVE,
            salon_origin_account_id: null,
            paired_at: new Date(),
            revoked_at: null,
            revoked_by: null,
          },
        });
        if (updated.count === 0) {
          return failure({ type: 'PAIR_REQUEST_NOT_FOUND', pairId: pair.id });
        }

        // Backstop: roll back when parallel activations of the same client crossed the platform cap.
        const postCount = await tx.clientStylistPair.count({
          where: {
            client_user_id: pair.client_user_id,
            ...ACTIVE_PAIR_FOR_CAP,
          },
        });
        if (!PRICING_POLICY.utils.canPairStylist(postCount - 1)) {
          throw new PairingLimitExceededRollback(postCount);
        }

        await confirmLifecycleConnection(
          tx,
          stylist_account_id,
          stylist_user_id
        );

        return success({
          success: true as const,
          client_user_id: pair.client_user_id,
        });
      },
      { isolationLevel: 'Serializable' }
    );
  } catch (error) {
    if (error instanceof PairingLimitExceededRollback) {
      return failure({
        type: 'PAIRING_LIMIT_REACHED',
        currentCount: error.currentCount,
        limit: PRICING_POLICY.PLATFORM_LIMITS.MAX_PAIRED_STYLISTS,
        planType: 'PLATFORM',
      });
    }
    if (isSerializationConflict(error)) {
      // 40001 is a lost SSI transaction, not proof of a cap breach: a retryable 429, as in ACCEPT.
      return failure({
        type: 'PAIRING_TOO_MANY_ACTIVE_SESSIONS',
        currentCount: -1,
        limit: -1,
      });
    }
    return databaseFailure('restoreRemovedClient_IO', error);
  }
};
