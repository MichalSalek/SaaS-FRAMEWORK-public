import { DB_CLIENT } from '@app/db/db.client';
import type { IDType } from '@kernel/application/application.types';
import type { Prisma } from '../../prisma/js-client';
import { canManageSalonProfile } from '@domain/salon-profile/salon-profile.policy';
import {
  resolveSalonAccess_IO,
  CURRENT_DIRECT_STYLIST_PAIR,
  salonCandidateWhere,
  salonCandidateSelect,
  salonContributorIds,
} from './salon-access.resolver';

// Direct seeds are shared across the favorites and gallery author readers.
const getDirectAuthorSeeds = (
  clientUserId: IDType,
  db: Prisma.TransactionClient
) =>
  db.clientStylistPair.findMany({
    where: {
      client_user_id: clientUserId,
      ...CURRENT_DIRECT_STYLIST_PAIR,
      client_user: { is_active: true },
    },
    select: { stylist_account_id: true },
  });

/**
 * Which of these authors may this client see PRIVATE (unpinned) works of right now?
 *
 * DECISION: the answer must match resolveSalonAccess_IO for each author, never a shortcut through another
 * author: a member's explicit disconnect, REVOKED by STYLIST, wins, and pair status alone misses salon access.
 * Direct seeds are batched with the resolver's active-client, visible-stylist and non-derived predicates. Favorites
 * and galleries batch the same candidates. Scalar selection preserves the original decision when the
 * per-author or per-batch bound is exceeded. Without a direct seed no salon branch applies.
 */
export const resolveAccessibleAuthorIds_IO = async (
  clientUserId: IDType,
  authorIds: readonly string[],
  db: Prisma.TransactionClient = DB_CLIENT.use
): Promise<string[]> => {
  if (authorIds.length === 0) {
    return [];
  }
  const directPairs = await getDirectAuthorSeeds(clientUserId, db);
  const direct = new Set(directPairs.map(pair => pair.stylist_account_id));
  const accessible = authorIds.filter(id => direct.has(id));
  if (direct.size === 0) {
    return accessible;
  }

  const pending = authorIds.filter(id => !direct.has(id));
  if (pending.length === 0) {
    return accessible;
  }
  const allowed = new Set<string>();
  const unresolved = [...new Set(pending)];
  const chunkSize = 20;
  const candidateLimit = 100;
  for (let offset = 0; offset < unresolved.length; offset += chunkSize) {
    const chunk = unresolved.slice(offset, offset + chunkSize);
    const candidates = await db.stylistAccount.findMany({
      where: salonCandidateWhere({ in: chunk }),
      select: salonCandidateSelect,
      take: candidateLimit + 1,
    });
    if (candidates.length > candidateLimit) {
      const fallback = await Promise.all(
        chunk.map(async id => ({
          id,
          access: await resolveSalonAccess_IO(clientUserId, id, db, true),
        }))
      );
      for (const row of fallback) {
        if (row.access) {
          allowed.add(row.id);
        }
      }
      continue;
    }
    const matches = candidates.map(salon => ({
      salon,
      contributors: salonContributorIds(salon),
    }));
    for (const id of chunk) {
      const ownCandidates = matches.filter(row =>
        row.contributors.includes(id)
      );
      if (ownCandidates.length > 10) {
        if (await resolveSalonAccess_IO(clientUserId, id, db, true)) {
          allowed.add(id);
        }
        continue;
      }
      // Scalar seed lookup takes at most 100, but this read needs only a boolean:
      // any matching seed makes that bounded query non-empty regardless of ordering.
      if (
        ownCandidates.some(
          row =>
            canManageSalonProfile(row.salon) &&
            row.contributors.some(contributor => direct.has(contributor))
        )
      ) {
        allowed.add(id);
      }
    }
  }
  if (allowed.size === 0) {
    return accessible;
  }
  // As in the scalar resolver, observe explicit disconnects after resolving the salon memberships.
  const revoked = await db.clientStylistPair.findMany({
    where: {
      client_user_id: clientUserId,
      stylist_account_id: { in: [...allowed] },
      status: 'REVOKED',
      revoked_by: 'STYLIST',
    },
    select: { stylist_account_id: true },
  });
  for (const pair of revoked) {
    allowed.delete(pair.stylist_account_id);
  }
  return [...accessible, ...pending.filter(id => allowed.has(id))];
};
