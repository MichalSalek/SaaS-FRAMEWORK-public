// StylistRemovedClients — „Usunięte i odrzucone”: the clients whose pair the stylist herself ended
// (removed from her list or declined) and the way back, under the list on „Twoje klientki”.
//
// DECISION: hidden entirely while loading, on error and when empty (a second error box under the
// list would be noise for a rare action) and folded by default: it is not the screen's main action.
// Restoring needs a confirmation (the client regains the full gallery and messages) and answers a
// plan or platform limit the way ACCEPT of a request does. Stack: TQ v5 + Disclosure + NavRow.

import { useState } from 'react';
import type { useTranslations } from 'next-intl';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react';
import { getEffectivePricingPlan } from '@kernel/domain/pricing/effective-plan';
import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { AvatarAtom } from '../../components/Avatar/Avatar.atom';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { DisclosureMolecule } from '../../components/Disclosure/Disclosure.molecule';
import {
  NavRowListMolecule,
  NavRowMolecule,
} from '../../components/NavRow/NavRow.molecule';
import { TypographyAtom } from '../../components/Typography/Typography.atom';
import { pushNewSnackbar } from '../../../application/app-snackbar/appSnackbar.possibilities.api';
import { isIOError } from '../../../application/http/io';
import { getQuotaFailureFeature } from '../../../application/pricing/quota.helpers';
import { useCurrentUserAccount } from '../../shared/hooks/useCurrentUserAccount';
import { flowErrorCode } from '../shared/analytics/flowErrorCode';
import {
  useRemovedClients,
  useRestoreRemovedClient,
} from '../shared/pairing/hooks/useRemovedClients';
import { QuotaUpgradeDialogOrganism } from '../shared/upsell/QuotaUpgradeDialog.organism';
import { StylistRestoreClientDialogMolecule } from './StylistRestoreClientDialog.molecule';
import styles from './StylistRemovedClients.module.css';

type TPairing = ReturnType<typeof useTranslations<'pages.pairing'>>;

type RemovedClient = NonNullable<
  ReturnType<typeof useRemovedClients>['data']
>['clients'][number];

export function StylistRemovedClientsOrganism({ t }: { t: TPairing }) {
  const removedQuery = useRemovedClients();
  const restoreMutation = useRestoreRemovedClient();
  const { data: currentUser } = useCurrentUserAccount();
  const [target, setTarget] = useState<{ id: string; name: string } | null>(
    null
  );
  const [quotaUpgradeOpen, setQuotaUpgradeOpen] = useState(false);

  const clients = removedQuery.data?.clients ?? [];
  const currentPlan = currentUser?.stylist_account
    ? getEffectivePricingPlan(currentUser.stylist_account)
    : PricingPlanValue.FREE;

  const handleRestore = () => {
    if (!target || restoreMutation.isPending) {
      return;
    }
    const { id, name } = target;
    restoreMutation.mutate(
      { pair_id: id },
      {
        onSuccess: () => {
          setTarget(null);
          pushNewSnackbar(t('restoreClientSuccess', { name }), 'success');
        },
        onError: error => {
          setTarget(null);
          const errorCode = flowErrorCode(error);
          const errorData = isIOError(error) ? error.httpError.data : undefined;
          if (
            getQuotaFailureFeature('clients', errorCode, errorData) ===
            'clients'
          ) {
            setQuotaUpgradeOpen(true);
            return;
          }
          if (
            errorCode === APP_EVENTS.INFO.APPLICATION.PLAN_LIMIT_REACHED_INFO &&
            isRecord(errorData) &&
            errorData.planType === 'PLATFORM'
          ) {
            pushNewSnackbar(t('requestClientLimitError'), 'error');
            return;
          }
          // Any other failure (a lost race, the network) still tells her the client was not restored.
          pushNewSnackbar(t('restoreClientError'), 'error');
        },
      }
    );
  };

  if (clients.length === 0) {
    return null;
  }

  return (
    <>
      <DisclosureMolecule
        title={t('removedClientsTitle')}
        summary={String(clients.length)}>
        <div className={styles.body}>
          <TypographyAtom variant='body2' className={styles.hint}>
            {t('removedClientsHint')}
          </TypographyAtom>
          <div className={styles.list}>
            <NavRowListMolecule ariaLabel={t('removedClientsTitle')}>
              {clients.map(client => (
                <RemovedClientRow
                  key={client.pair_id}
                  client={client}
                  t={t}
                  onRestore={name => setTarget({ id: client.pair_id, name })}
                />
              ))}
            </NavRowListMolecule>
          </div>
        </div>
      </DisclosureMolecule>
      <StylistRestoreClientDialogMolecule
        clientName={target?.name ?? ''}
        t={t}
        open={target !== null}
        isPending={restoreMutation.isPending}
        onConfirm={handleRestore}
        onOpenChange={next => {
          if (!next) {
            setTarget(null);
          }
        }}
      />
      <QuotaUpgradeDialogOrganism
        open={quotaUpgradeOpen}
        feature='clients'
        currentPlan={currentPlan}
        onClose={() => setQuotaUpgradeOpen(false)}
      />
    </>
  );
}

function RemovedClientRow({
  client,
  t,
  onRestore,
}: {
  client: RemovedClient;
  t: TPairing;
  onRestore: (name: string) => void;
}) {
  const name = client.name?.trim() || t('clientAnonymous');
  return (
    <NavRowMolecule
      leading={
        <AvatarAtom
          name={name}
          src={client.avatar_url ?? undefined}
          size='md'
          decorative
        />
      }
      label={name}
      end={
        <ButtonAtom
          variant='outlined'
          size='sm'
          icon={<ArrowCounterClockwiseIcon size={16} weight='regular' />}
          onClick={() => onRestore(name)}
          className='press-feedback'>
          {t('restoreClientButton')}
        </ButtonAtom>
      }
    />
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
