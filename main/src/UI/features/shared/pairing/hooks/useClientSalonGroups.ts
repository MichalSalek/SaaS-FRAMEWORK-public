import { useQuery } from '@tanstack/react-query';
import { SystemRoleId } from '@kernel/models/db_models.manual.dto';
import { queryKeys } from '../../../../../application/http/queryKeys.factory';
import { pairingGetMyPairs } from '../../../../../domain/pairing/pairingIO.possibilities.api';
import { useCurrentUserAccount } from '../../../../shared/hooks/useCurrentUserAccount';
import { useSessionRoleId } from '../../../../shared/hooks/useSessionRole';
import { hasSessionToken } from '../../../../shared/hooks/currentUser.query';

/** Salon addressees are returned on the first client page, including for dual-role clients. */
export function useClientSalonGroups() {
  const { data: account, isError: accountFailed } = useCurrentUserAccount();
  const roleId = useSessionRoleId() ?? account?.role_id;
  const stylistView =
    roleId === SystemRoleId.STYLIST_ROLE &&
    Boolean(account?.stylist_account?.account_id);
  const enabled =
    hasSessionToken() &&
    (account !== undefined || accountFailed) &&
    !stylistView;
  const query = useQuery({
    queryKey: queryKeys.pairing.salonGroups(account?.id, roleId),
    // The complete salon group is independent of the size of the pair page.
    queryFn: ({ signal }) => pairingGetMyPairs({ take: 1 }, { signal }),
    select: page => page.salons ?? [],
    staleTime: 60_000,
    enabled,
  });
  return {
    ...query,
    salons: enabled ? query.data : undefined,
    isError: enabled && query.isError,
  };
}
