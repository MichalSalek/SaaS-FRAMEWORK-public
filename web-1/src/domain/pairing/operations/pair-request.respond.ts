import { confirmLifecycleConnection } from '@domain/email/lifecycle-connection.receipt';
import { AccountTypeValue } from '@kernel/models/db_models.generated.dto';
import { ACTIVE_PAIR_FOR_CAP } from '@domain/pairing/pairing-cap.predicates';
import { getPlanConfig } from '@app/pricing/plan-config.cache';
import { batchResolveLocales } from '@app/email-handler/lifecycle/email-locale-batch.resolver';
import { getLocaleOrDefault } from '@kernel/domain/i18n/i18n.config';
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
import { PairingStatusValue } from '@kernel/models/db_models.generated.dto';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { isSerializationConflict } from '@app/db/serialization-conflict';
import { withWriteTx } from '@app/db/with-write-tx';
import { PairingLimitExceededRollback } from './pairing-rollback.helper';
import { CLEARED_PAIR_REQUEST_CONTEXT } from '../pair-request.context';
import { pairRequestCrmNoteWrite } from '../pair-request-crm-note';

/**
 * The stylist's response to a PENDING request. ACCEPT = PENDING -> ACTIVE under the FULL checks of both caps
 * (client platform cap + stylist plan cap) in a Serializable transaction, the same hard guard as the session
 * code claim (count() is the SSI serialization point; a conflicting accept is retried, and exhausted retries
 * answer 429). DECLINE = the row UNCONDITIONALLY returns to REVOKED (crm_note and the messenger thread survive, same
 * as read-only history; see the DECLINE branch).
 */
export const respondPairRequest_IO = async ({
  stylist_account_id,
  stylist_user_id,
  stylist_pricing_plan,
  pair_id,
  action,
}: {
  stylist_account_id: string;
  stylist_user_id: string;
  stylist_pricing_plan: PricingPlan;
  pair_id: string;
  action: 'ACCEPT' | 'DECLINE';
}): Promise<
  OperationResult<
    { success: true; status: 'ACTIVE' | 'DECLINED'; client_user_id: string },
    | PairRequestNotFoundError
    | PairingLimitReachedError
    | PairingTooManyActiveSessionsError
    | DatabaseError
  >
> => {
  try {
    const planConfig = await getPlanConfig(stylist_pricing_plan);
    const locales =
      action === 'ACCEPT'
        ? await batchResolveLocales([stylist_user_id])
        : undefined;
    const stylistLocale = getLocaleOrDefault(locales?.get(stylist_user_id));

    // DECISION: withWriteTx re-runs this callback on a 40001/40P01 (database-only: planConfig and the
    // locale are resolved above, nothing here mails, emits or mutates outer state). The 429 mapping below
    // sees a serialization conflict only after the retries are exhausted.
    return await withWriteTx(
      async tx => {
        // Ownership + state in ONE condition (anti-oracle): a foreign request, a missing row and a non-PENDING
        // status are the same NOT_FOUND.
        //
        // DECISION: ACCEPT and DECLINE are asymmetric on the client's liveness. ACCEPT requires
        // client_user.is_active=true: otherwise the stylist lifted to ACTIVE a pair with a client the API HIDES
        // from her (soft-delete DOMAIN_SSOT §13.1 or admin-disable; getPendingPairRequests_IO and getMyPairs_IO
        // filter is_active), i.e. an invisible pair eating a slot of both caps (see pairing-cap.predicates.ts). A
        // dead client collapses into the same PAIR_REQUEST_NOT_FOUND, so no "that account vanished" oracle.
        // DECLINE deliberately accepts such a row: the client can vanish BETWEEN rendering the request list and
        // the tap on "Odrzuć", and a refusal grants nothing (it only cleans up the request), so a 404 in that
        // race would only annoy the stylist.
        const pair = await tx.clientStylistPair.findFirst({
          where: {
            id: pair_id,
            stylist_account_id,
            status: PairingStatusValue.PENDING,
            ...(action === 'ACCEPT'
              ? { client_user: { is_active: true } }
              : {}),
          },
          select: {
            id: true,
            client_user_id: true,
            paired_at: true,
            crm_note: true,
            crm_note_updated_at: true,
            request_place: true,
            request_note: true,
          },
        });
        if (!pair) {
          return failure({ type: 'PAIR_REQUEST_NOT_FOUND', pairId: pair_id });
        }

        if (action === 'DECLINE') {
          // DECISION: a stylist's decline always REVOKES the row and NEVER deletes it. The earlier
          // branch "revoked_at === null -> delete" removed the pair, and StylistClientMessage hangs on it with
          // onDelete: Cascade while the messenger is open already in PENDING, so one "Odrzuć" erased the whole
          // conversation for BOTH sides, without a trace or the client's consent. REVOKED keeps the thread as
          // read-only history (revoke retention model) and crm_note. revoked_by=STYLIST closes the loop: a
          // declined client cannot lift the row back to PENDING (see createPairRequest_IO); the way back is
          // only scanning the stylist's code.
          await tx.clientStylistPair.update({
            where: { id: pair.id },
            data: {
              status: PairingStatusValue.REVOKED,
              revoked_at: new Date(),
              revoked_by: AccountTypeValue.STYLIST,
              ...CLEARED_PAIR_REQUEST_CONTEXT,
            },
          });
          return success({
            success: true as const,
            status: 'DECLINED' as const,
            client_user_id: pair.client_user_id,
          });
        }

        // ACCEPT checks both caps, the same as claim. PENDING did not count toward
        // the limits, so the pair starts costing a slot on both sides only here.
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

        // Atomic guard (wzorzec claim krok 3): WHERE powtarza wszystkie
        // race-loser predykaty — przegrany współbieżny accept/decline/claim
        // trafia count=0 → NOT_FOUND zamiast podwójnej aktywacji.
        const activatedAt = new Date();
        const updated = await tx.clientStylistPair.updateMany({
          where: {
            id: pair.id,
            stylist_account_id,
            status: PairingStatusValue.PENDING,
            // Also a lost race when the client disappeared after the read above.
            // ACCEPT never activates a pair whose other side is not visible.
            client_user: { is_active: true },
          },
          data: {
            status: PairingStatusValue.ACTIVE,
            salon_origin_account_id: null,
            paired_at: activatedAt,
            revoked_at: null,
            ...pairRequestCrmNoteWrite(pair, stylistLocale, activatedAt),
            ...CLEARED_PAIR_REQUEST_CONTEXT,
            // Symmetric with revoked_at and with the claim upsert: the pair is live
            // again, so the mark of the previous cut no longer applies. Leaving it
            // produced an ACTIVE row that still said the stylist had removed her.
            revoked_by: null,
          },
        });
        if (updated.count === 0) {
          return failure({ type: 'PAIR_REQUEST_NOT_FOUND', pairId: pair.id });
        }

        // Post-upsert backstop (parytet z claim 4.1): rollback gdy równoległe
        // accepty tej samej KLIENTKI przekroczyły platform-cap mimo pre-checku.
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
          status: 'ACTIVE' as const,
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
      // 40001 = przegrana tx SSI (rw-conflict), NIE dowód breachu capa —
      // retry przejdzie albo trafi w deterministyczny pre-check. Mapowanie na
      // PAIRING_LIMIT_REACHED dawało fałszywe, trwałe 403 „limit -1/-1"
      // (Codex #3). Parytet z claim: retryable 429 TOO_MANY.
      return failure({
        type: 'PAIRING_TOO_MANY_ACTIVE_SESSIONS',
        currentCount: -1,
        limit: -1,
      });
    }
    return databaseFailure('respondPairRequest_IO', error);
  }
};
