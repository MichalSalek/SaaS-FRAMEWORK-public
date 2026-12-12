// Order switch of „Twoje klientki”: what needs the stylist first (default) or who has been away
// longest (owner). The second order reads the paid visit history, so on Free it shows one
// sentence about Pro instead of reordering.
import { type useTranslations } from 'next-intl';
import { LockKeyIcon } from '@phosphor-icons/react';
import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import { AppLinkAtom } from '../../components/AppLink/AppLink.atom';
import { SegmentedControlMolecule } from '../../components/SegmentedControl/SegmentedControl.molecule';
import { buildPlanPayDeepLink } from '../shared/pricing/pricingFunnelHref';
import type { ClientListOrder } from '../shared/pairing/clientRecency.logic';
import styles from './PairingPage.module.css';

type TPairing = ReturnType<typeof useTranslations<'pages.pairing'>>;

export function ClientListOrderMolecule({
  order,
  onChange,
  locked,
  retentionDays,
  t,
}: {
  order: ClientListOrder;
  onChange: (order: ClientListOrder) => void;
  locked: boolean;
  /** Pro window in days; null = the whole history. */
  retentionDays: number | null;
  t: TPairing;
}) {
  return (
    <div className={styles.listOrder}>
      <SegmentedControlMolecule
        ariaLabel={t('clientOrderLabel')}
        value={order}
        onChange={onChange}
        size='sm'
        options={[
          { value: 'attention', label: t('clientOrderAttention') },
          {
            value: 'absence',
            label: t('clientOrderAbsence'),
            ...(locked
              ? { icon: <LockKeyIcon size={14} weight='bold' aria-hidden /> }
              : {}),
          },
        ]}
      />
      {order === 'absence' && locked && (
        <p className={styles.listOrderHint}>
          {t('clientOrderLockedHint')}{' '}
          <AppLinkAtom
            className={styles.listOrderLink}
            href={buildPlanPayDeepLink(PricingPlanValue.PRO, 'month')}>
            {t('clientOrderLockedCta')}
          </AppLinkAtom>
        </p>
      )}
      {order === 'absence' && !locked && retentionDays !== null && (
        <p className={styles.listOrderHint}>
          {t('clientOrderWindowHint', { days: retentionDays })}
        </p>
      )}
    </div>
  );
}
