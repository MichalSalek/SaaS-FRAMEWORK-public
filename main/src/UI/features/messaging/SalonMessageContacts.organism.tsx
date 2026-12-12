import { useState } from 'react';
import { SalonContactDialogOrganism } from './SalonContactDialog.organism';
import { useTranslations } from 'next-intl';
import { useClientSalonGroups } from '../shared/pairing/hooks/useClientSalonGroups';
import {
  NavRowListMolecule,
  NavRowMolecule,
} from '../../components/NavRow/NavRow.molecule';
import { AvatarAtom } from '../../components/Avatar/Avatar.atom';
import { ErrorStateMolecule } from '../../components/ErrorState/ErrorState.molecule';
export function SalonMessageContactsOrganism() {
  const query = useClientSalonGroups();
  const t = useTranslations('salon.profile');
  const [target, setTarget] = useState<{
    account_id: string;
    name: string;
  } | null>(null);
  if (query.isError) {
    return (
      <ErrorStateMolecule
        message={t('loadError')}
        retryLabel={t('retry')}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }
  const salons = query.salons ?? [];
  if (!salons.length) {
    return null;
  }
  return (
    <section>
      {salons.map(salon => (
        <NavRowListMolecule
          key={salon.account_id}
          label={
            salons.length > 1
              ? `${t('salonContacts')} ${salon.name}`
              : t('salonContacts')
          }>
          {salon.members.map(person => (
            <NavRowMolecule
              key={person.account_id}
              label={person.name}
              leading={
                <AvatarAtom
                  name={person.name}
                  src={person.avatar_url ?? undefined}
                  decorative
                />
              }
              onClick={() => setTarget(person)}
              trailing='disc'
            />
          ))}
        </NavRowListMolecule>
      ))}
      <SalonContactDialogOrganism
        target={target}
        onClose={() => setTarget(null)}
      />
    </section>
  );
}
