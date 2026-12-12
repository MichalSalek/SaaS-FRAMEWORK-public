import { DB_CLIENT } from '@app/db/db.client';
import { canManageSalonProfile } from '@domain/salon-profile/salon-profile.policy';
import {
  CURRENT_DIRECT_STYLIST_PAIR,
  salonCandidatesForStylist,
  salonContributorIds,
} from '@domain/pairing/salon-access.resolver';
import type { Prisma } from '../../../prisma/js-client';

/** A client can have several direct connections into the same salon. Return one ID per client. */
async function currentDerivedClients(
  stylistAccountId: string,
  clientIds: string[],
  db: Prisma.TransactionClient
) {
  const candidates = await salonCandidatesForStylist(stylistAccountId, db);
  const contributors = [
    ...new Set(
      candidates.filter(canManageSalonProfile).flatMap(salonContributorIds)
    ),
  ];
  // A derived row from the note query may have become a direct connection in the meantime.
  const alternatives: Prisma.UserWhereInput[] = [
    {
      client_pairings: {
        some: {
          ...CURRENT_DIRECT_STYLIST_PAIR,
          stylist_account_id: stylistAccountId,
        },
      },
    },
  ];
  if (contributors.length > 0) {
    alternatives.push({
      client_pairings: {
        some: {
          ...CURRENT_DIRECT_STYLIST_PAIR,
          stylist_account_id: { in: contributors },
        },
        none: {
          stylist_account_id: stylistAccountId,
          status: 'REVOKED',
          revoked_by: 'STYLIST',
        },
      },
    });
  }
  const clients = await db.user.findMany({
    where: { id: { in: clientIds }, is_active: true, OR: alternatives },
    select: { id: true },
  });
  return new Set(clients.map(client => client.id));
}

/** Both note lists share the per-client decision for the duration of this request. */
export const createCurrentPairFilter = (
  stylistAccountId: string,
  db: Prisma.TransactionClient = DB_CLIENT.use
) => {
  const checks = new Map<string, boolean>();
  return async <T extends { salon_origin_account_id: string | null }>(
    pairs: T[],
    clientId: (pair: T) => string
  ): Promise<T[]> => {
    const unresolved = new Set<string>();
    for (const pair of pairs) {
      const id = clientId(pair);
      if (checks.has(id) || unresolved.has(id)) {
        continue;
      }
      if (pair.salon_origin_account_id) {
        unresolved.add(id);
      } else {
        checks.set(id, true);
      }
    }
    if (unresolved.size > 0) {
      const allowed = await currentDerivedClients(
        stylistAccountId,
        [...unresolved],
        db
      );
      for (const id of unresolved) {
        checks.set(id, allowed.has(id));
      }
    }
    return pairs.filter(pair => checks.get(clientId(pair)));
  };
};
