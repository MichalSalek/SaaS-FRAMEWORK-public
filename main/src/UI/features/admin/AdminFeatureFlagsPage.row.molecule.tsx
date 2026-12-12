// UI/features/admin/AdminFeatureFlagsPage.row.molecule.tsx
// One feature flag as a setting row: its name (bold, one piece), what it does
// (regular), its key, one line of state, and a switch with its state in a
// word. The row's skeleton has the same boxes.

import { useTranslations } from 'next-intl';
import { ClockIcon, WarningIcon } from '@phosphor-icons/react';
import { SkeletonAtom } from '../../components/Skeleton/Skeleton.atom';
import { StatusPillAtom } from '../../components/StatusPill/StatusPill.atom';
import { ToggleAtom } from '../../components/Toggle/Toggle.atom';
import { formatDate } from '../../../application/date/date.utils';
import type { FeatureFlagItem } from './hooks/useAdminFeatureFlags';
import { getRetirementStatus } from './feature-flags.model';
import { SoftBreakTextAtom } from '../../components/SoftBreakText/SoftBreakText.atom';
import {
  FEATURE_FLAG_KEYS,
  type FeatureFlagKey,
} from '@kernel/domain/feature-flags/feature-flags.config';
import styles from './AdminFeatureFlagsPage.module.css';

// DECISION: every flag defined in the kernel has a Polish name and a help text in the locale files
// (`admin.featureFlags.flagLabels` and `flagHelp`: what it is and does, when to switch it on, when to
// switch it off). The list comes from FEATURE_FLAG_KEYS, so a new flag without its copy fails the
// typecheck instead of showing the English seed description. Only a DB row the kernel no longer knows
// falls back to its key and stored description. (owner)
const KNOWN_FLAGS: readonly FeatureFlagKey[] = Object.values(FEATURE_FLAG_KEYS);

function knownFlag(key: string): FeatureFlagKey | null {
  return KNOWN_FLAGS.find(known => known === key) ?? null;
}

export function FlagRowSkeletonMolecule() {
  return (
    <li className={styles.row} aria-hidden='true'>
      <div className={styles.text}>
        <SkeletonAtom variant='text' width='50%' height={20} />
        <SkeletonAtom variant='text' width='75%' height={16} />
        <SkeletonAtom variant='text' width='45%' height={16} />
        <SkeletonAtom variant='text' width='35%' height={16} />
      </div>
      <div className={styles.control}>
        <SkeletonAtom variant='rect' width={44} height={24} />
      </div>
    </li>
  );
}

interface FlagRowProps {
  flag: FeatureFlagItem;
  /** The toggle of THIS flag is on its way to the server. */
  isPending: boolean;
  /** The last toggle of this flag failed (it was rolled back). */
  hasFailed: boolean;
  onToggle: (key: string, nextEnabled: boolean) => void;
}

export function FlagRowMolecule({
  flag,
  isPending,
  hasFailed,
  onToggle,
}: FlagRowProps) {
  const t = useTranslations('admin.featureFlags');
  const known = knownFlag(flag.key);
  const retirement = getRetirementStatus(flag.expires_at ?? null);

  return (
    <li className={styles.row}>
      <div className={styles.text}>
        <p className={styles.label}>
          {known !== null ? (
            t(`flagLabels.${known}`)
          ) : (
            <SoftBreakTextAtom>{flag.key}</SoftBreakTextAtom>
          )}
        </p>
        {known !== null ? (
          <>
            <p className={styles.description}>{t(`flagHelp.${known}.what`)}</p>
            <p className={styles.description}>
              <span className={styles.helpLead}>{t('helpEnable')}</span>{' '}
              {t(`flagHelp.${known}.on`)}
            </p>
            <p className={styles.description}>
              <span className={styles.helpLead}>{t('helpDisable')}</span>{' '}
              {t(`flagHelp.${known}.off`)}
            </p>
          </>
        ) : flag.description ? (
          // A DB row the kernel no longer knows: what the database says.
          <p className={styles.description}>{flag.description}</p>
        ) : null}
        {/* A named flag shows its key; an unknown one is already named by it. */}
        {known !== null && (
          <p className={styles.flagKey}>
            <SoftBreakTextAtom>{flag.key}</SoftBreakTextAtom>
          </p>
        )}
        {/* ONE line of state under the row: saving, a failed save, or the date
            of the last change. It is always there, so a toggle moves nothing,
            and a failure is said next to the switch that caused it. */}
        <p className={styles.state} role='status'>
          {isPending ? (
            t('rowSaving')
          ) : hasFailed ? (
            <span className={styles.stateError}>{t('rowSaveError')}</span>
          ) : (
            <span className={styles.nowrap}>
              {t('changedLabel', { date: formatDate(flag.updated_at) })}
            </span>
          )}
        </p>
        {/* DECISION: the admin UI READS expires_at (retirement pill) but has no control to SET
            it. expires_at is given at seed / migration, feature-flag-expiry.interceptor flips
            expired flags, and enabling a flag clears a stale expiry. No flag has expires_at in
            prod, so a manual control is not built; do not flag it as a bug. */}
        {retirement.kind === 'overdue' && (
          <StatusPillAtom
            color='var(--color-error)'
            icon={<WarningIcon size={14} weight='fill' aria-hidden='true' />}
            label={t('retirementOverdue', { days: retirement.daysOverdue })}
          />
        )}
        {retirement.kind === 'expiring' && (
          <StatusPillAtom
            color='var(--color-warning)'
            icon={<ClockIcon size={14} weight='fill' aria-hidden='true' />}
            label={t('retirementExpiring', { days: retirement.daysLeft })}
          />
        )}
      </div>
      <div className={styles.control}>
        {/* The switch plus a word, like on the config page: colour alone must
            not carry the state. The word stands BEFORE the switch in a slot
            of fixed width, so „Wł.” / „Wył.” never moves the switch. */}
        <span className={styles.stateWord} aria-hidden='true'>
          {flag.is_enabled ? t('stateOn') : t('stateOff')}
        </span>
        <ToggleAtom
          checked={flag.is_enabled}
          disabled={isPending}
          aria-busy={isPending}
          onChange={() => onToggle(flag.key, !flag.is_enabled)}
          aria-label={t('toggleAriaLabel', { key: flag.key })}
        />
      </div>
    </li>
  );
}
