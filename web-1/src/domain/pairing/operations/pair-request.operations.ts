import { DB_CLIENT } from '@app/db/db.client';
import { emitInfoEvent } from '@app/events/event-bus';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { success, failure } from '@kernel/application/result.types';
import {
  AccountTypeValue,
  PairingStatusValue,
} from '@kernel/models/db_models.generated.dto';
import { USER_POLICY } from '@kernel/policies/user.policy';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { isP2002 } from '@app/db/prisma-error';
import {
  type PairRequestResult,
  resolvePairRequestAfterUniqueRace,
  isRapidPairReassert,
  lostPairRequestResult,
} from './pair-request.result';
import { pairRequestContextWrite } from '../pair-request.context';

export { cancelPairRequest_IO } from './pair-request.cancel';

type CreatePairRequestInput = {
  client_user_id: string;
  stylist_account_id: string;
  place?: string | null;
  note?: string | null;
  retryAfterContactRace?: boolean;
};

/**
 * A connection request from a standing QR code or a public profile. The client
 * creates a PENDING pair with no access (every path filters status ACTIVE), and
 * the stylist lifts it to ACTIVE in one tap (respondPairRequest_IO). Pair caps
 * are not checked on the request: PENDING takes no slot. Both caps are guarded
 * at ACCEPT, the same as claim. Anti-spam is the endpoint rate limit plus
 * uniqueness of (client, stylist).
 */
// DECISION: PAIR_REQUEST_SENT is emitted HERE, after the pair row has committed, so the route only maps the
// result. Only a request that was actually created or reactivated with a recipient emits (`created` and
// `notify`; a repeat POST, an already-paired or muted stylist emits nothing). The retry after a contact race
// and the P2002 loser run inside the core, so exactly one emission happens per call. Fire-and-forget
// (emitInfoEvent); the mail lives in the pair-request-sent listener. `client_name` is the sender's display
// name for that mail. The only caller today is the request-pair route.
export const createPairRequest_IO = async (
  input: CreatePairRequestInput & { client_name?: string | null }
): Promise<PairRequestResult> => {
  const { client_name, ...coreInput } = input;
  const result = await createPairRequestCore_IO(coreInput);
  // pair_id is set on every branch that sets notify.
  if (
    result.success &&
    result.data.created &&
    result.data.notify &&
    result.data.pair_id
  ) {
    emitInfoEvent(APP_EVENTS.INFO.PAIRING.PAIR_REQUEST_SENT, {
      stylistUserId: result.data.notify.stylist_user_id,
      stylistEmail: result.data.notify.stylist_email,
      stylistName: result.data.notify.stylist_name,
      clientName: client_name ?? null,
      pairId: result.data.pair_id,
      clientUserId: input.client_user_id,
    });
  }
  return result;
};

const createPairRequestCore_IO = async (
  input: CreatePairRequestInput
): Promise<PairRequestResult> => {
  const {
    client_user_id,
    stylist_account_id,
    place,
    note,
    retryAfterContactRace = true,
  } = input;
  const context = pairRequestContextWrite(place, note);
  try {
    return await DB_CLIENT.use.$transaction(async tx => {
      const stylistAccount = await tx.stylistAccount.findUnique({
        where: { account_id: stylist_account_id },
        select: {
          display_name: true,
          created_by_user_id: true,
          account_status: true,
          // Fields for the "request waiting" mail (emitted by createPairRequest_IO).
          // They do not go into the client's response. The stylist's PII stays on the server.
          created_by_user: {
            select: { email: true, name: true, is_active: true },
          },
        },
      });

      // Anti-oracle, same as claim: a missing, inactive or own stylist (a
      // dual-role self-pair) is one NOT_FOUND, with nothing leaked.
      // is_active is checked explicitly, not via the cascade. Soft-delete and
      // disable set account_status in the same transaction today, so the gate
      // above would also fire, but that is a coincidence, not the contract.
      // ACCEPT in respondPairRequest_IO and the request list check account
      // liveness directly. If a path ever disabled a user without touching
      // account status, the request still would not reach a dead recipient
      // and would not mail them.
      if (
        !stylistAccount ||
        !USER_POLICY.utils.IS_ACCOUNT_STATUS_ACTIVE(
          stylistAccount.account_status
        ) ||
        stylistAccount.created_by_user.is_active === false ||
        stylistAccount.created_by_user_id === client_user_id
      ) {
        return failure({
          type: 'PAIR_REQUEST_STYLIST_NOT_FOUND',
          stylistAccountId: stylist_account_id,
        });
      }

      const existing = await tx.clientStylistPair.findUnique({
        where: {
          client_user_id_stylist_account_id: {
            client_user_id,
            stylist_account_id,
          },
        },
        select: {
          id: true,
          status: true,
          revoked_by: true,
          // Time of the PREVIOUS request (see the reassert-window DECISION below).
          paired_at: true,
          last_pair_request_at: true,
          // Hide = mute: if the stylist hid this conversation a repeated request sends her no mail (see `notify` below).
          stylist_hidden_at: true,
        },
      });

      // ACTIVE means already connected (the client scans a salon she is already
      // paired with). PENDING means the request is already waiting. paired_at
      // is not refreshed, so repeated requests do not bump list position.
      if (existing?.status === PairingStatusValue.ACTIVE) {
        return success({
          status: 'ALREADY_PAIRED' as const,
          display_name: stylistAccount.display_name,
          created: false,
          pair_id: existing.id,
          notify: null,
        });
      }
      if (existing?.status === PairingStatusValue.PENDING) {
        return success({
          status: 'PENDING' as const,
          display_name: stylistAccount.display_name,
          created: false,
          pair_id: existing.id,
          notify: null,
        });
      }

      if (existing) {
        // DECISION: a stylist-side revoke is IRREVERSIBLE for the client. Re-requesting used to lift every
        // REVOKED row back to PENDING, and `canSendToPair` allows PENDING, so a removed client regained the right
        // to write to the stylist's inbox, in the same thread, with one POST (confirmed live: revoke -> 403 on a
        // message -> request-pair -> 201, in a loop). "Remove this person" is the stylist's only control over who
        // contacts her. DECLINE behaved the same and each turn re-armed the "request waiting" mail. Re-pairing
        // stays possible only with the stylist's CONSENT, by scanning her code (session claim), never
        // unilaterally. The answer is masked as the same NOT_FOUND as a missing or inactive stylist (the client
        // cannot tell whether she was removed or the account vanished), like the gate above. revoked_by = NULL
        // rows predate the column and are treated like a client-side revoke so existing relations are not
        // retroactively blocked.
        if (
          existing.status === PairingStatusValue.REVOKED &&
          existing.revoked_by === AccountTypeValue.STYLIST
        ) {
          return failure({
            type: 'PAIR_REQUEST_STYLIST_NOT_FOUND',
            stylistAccountId: stylist_account_id,
          });
        }

        // REVOKED returns to PENDING after a cut-off. revoked_at stays (the pair was once
        // active; decline restores REVOKED instead of deleting, which keeps crm_note).
        // paired_at is the request time. WHERE status is REVOKED, so a parallel claim that
        // already set ACTIVE is not overwritten. count 0 is a lost race: re-read and answer
        // by the row that is there (ACTIVE answers ALREADY_PAIRED).
        // DECISION: the WHERE also carries the revoke author that was read. Status alone
        // misses a row that left REVOKED and came back between the read and this write
        // (client opens a contact, stylist ends it: REVOKED by CLIENT -> CONTACT -> REVOKED by
        // STYLIST), and the request would lift a cut-off the stylist had just made final.
        // Same condition as openContact_IO. Test: pair-request.revoke-durability.test.ts
        // DECISION: a re-request inside the reassert window is the same request restated.
        // The row returns to PENDING, created stays false, and paired_at is not refreshed.
        const isRapidReassert = isRapidPairReassert(existing);
        const requestTime = new Date();

        const flipped = await tx.clientStylistPair.updateMany({
          where: {
            id: existing.id,
            status: existing.status,
            revoked_by: existing.revoked_by,
          },
          data: {
            status: PairingStatusValue.PENDING,
            ...(isRapidReassert
              ? {}
              : { paired_at: requestTime, last_pair_request_at: requestTime }),
            ...context,
          },
        });
        if (flipped.count === 0) {
          const current = await tx.clientStylistPair.findUnique({
            where: { id: existing.id },
            select: { status: true },
          });
          return lostPairRequestResult(
            current?.status,
            existing.id,
            stylistAccount.display_name,
            stylist_account_id
          );
        }
        if (isRapidReassert) {
          return success({
            status: 'PENDING' as const,
            display_name: stylistAccount.display_name,
            created: false,
            pair_id: existing.id,
            notify: null,
          });
        }

        // DECISION: HIDE = MUTE. A stylist who HID this conversation gets no mail about a repeated request (the
        // stylist_hidden_at marker survives the REVOKED -> PENDING transition, so a re-request does not reveal the
        // thread). `created` and the client's response stay identical (anti-oracle: she cannot learn she was
        // muted). The request itself is real: it returns to the pending list after "Przywróć" in the inbox.
        return success({
          status: 'PENDING' as const,
          display_name: stylistAccount.display_name,
          created: true,
          pair_id: existing.id,
          notify:
            existing.stylist_hidden_at != null
              ? null
              : {
                  stylist_user_id: stylistAccount.created_by_user_id,
                  stylist_email: stylistAccount.created_by_user.email,
                  stylist_name: stylistAccount.created_by_user.name,
                },
        });
      }

      const requestTime = new Date();
      const createdPair = await tx.clientStylistPair.create({
        data: {
          client_user_id,
          stylist_account_id,
          status: PairingStatusValue.PENDING,
          paired_at: requestTime,
          last_pair_request_at: requestTime,
          ...context,
        },
        select: { id: true },
      });

      return success({
        status: 'PENDING' as const,
        display_name: stylistAccount.display_name,
        created: true,
        pair_id: createdPair.id,
        notify: {
          stylist_user_id: stylistAccount.created_by_user_id,
          stylist_email: stylistAccount.created_by_user.email,
          stylist_name: stylistAccount.created_by_user.name,
        },
      });
    });
  } catch (error) {
    // Wyścig dwóch PIERWSZYCH próśb tej samej pary (dwa urządzenia / HTTP
    // retry): przegrany create łapie unique-violation — to idempotentny
    // sukces, nie 500 (Codex #2; wzorzec session-container P2002).
    if (isP2002(error)) {
      return resolvePairRequestAfterUniqueRace({
        client_user_id,
        stylist_account_id,
        ...(retryAfterContactRace
          ? {
              onContact: () =>
                createPairRequestCore_IO({
                  ...input,
                  retryAfterContactRace: false,
                }),
            }
          : {}),
      });
    }
    return databaseFailure('createPairRequest_IO', error);
  }
};

export { respondPairRequest_IO } from './pair-request.respond';
