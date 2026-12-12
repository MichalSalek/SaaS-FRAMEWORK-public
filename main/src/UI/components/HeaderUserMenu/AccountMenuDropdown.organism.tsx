import { useRouter } from 'next/router';
import { useTranslations } from 'next-intl';
import {
  CaretDownIcon,
  GearIcon,
  SignOutIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import {
  useAuth,
  useCurrentUser,
} from '../../contexts/AuthContext.composition';
import { useCurrentUserAccount } from '../../shared/hooks/useCurrentUserAccount';
import { OwnPersonAvatarMolecule } from '../../shared/profile/OwnPersonAvatar.molecule';
import { AppMenuAtom } from '../../primitives/AppMenu.atom';
import styles from './HeaderUserMenu.module.css';

// DECISION: the dropdown lives in its own module so HeaderUserMenu.organism can load it with
// next/dynamic. It carries the Base UI menu (about 100 KB parsed with floating-ui), and only a
// live-session visitor ever sees it; the logged-out sales traffic of the public pages never
// downloads it (bundle baseline 2026-12, docs/TESTS/BUNDLE_BASELINE_2026-12.md).

/**
 * Account avatar + dropdown (Panel / Moje konto / Wyloguj). Shared by the
 * desktop public header and the mobile top-bar slot. It renders only the
 * authenticated-account chrome — callers gate WHETHER to mount it on
 * useHasLiveAccountSession(), so a stale token never paints a dropdown.
 */
interface AccountMenuDropdownProps {
  panelHref?: string;
}

export function AccountMenuDropdownOrganism({
  panelHref = ROUTES_FRONT.APP,
}: AccountMenuDropdownProps) {
  const t = useTranslations('layout.public');
  const router = useRouter();
  const { logout } = useAuth();
  const { user } = useCurrentUser();
  const { data: currentUser } = useCurrentUserAccount();
  const displayName =
    currentUser?.name?.trim() ||
    currentUser?.email ||
    user?.name?.trim() ||
    user?.email ||
    '';

  return (
    <AppMenuAtom>
      <AppMenuAtom.Trigger
        className={styles.trigger}
        aria-label={t('userMenu.ariaLabel')}>
        <OwnPersonAvatarMolecule
          person={
            currentUser ?? { name: displayName, image: user?.image ?? null }
          }
          size='sm'
        />
        <CaretDownIcon
          size={14}
          weight='bold'
          className={styles.caret}
          aria-hidden='true'
        />
      </AppMenuAtom.Trigger>
      <AppMenuAtom.Content align='end' sideOffset={10} className={styles.menu}>
        <AppMenuAtom.Item
          className={styles.item}
          onClick={() => void router.push(panelHref)}>
          <SquaresFourIcon size={18} aria-hidden='true' />
          {t('userMenu.panel')}
        </AppMenuAtom.Item>
        <AppMenuAtom.Item
          className={styles.item}
          onClick={() => void router.push(ROUTES_FRONT.USER_ACCOUNT)}>
          <GearIcon size={18} aria-hidden='true' />
          {t('userMenu.account')}
        </AppMenuAtom.Item>
        <AppMenuAtom.Separator />
        <AppMenuAtom.Item
          className={`${styles.item} ${styles.danger}`}
          onClick={logout}>
          <SignOutIcon size={18} aria-hidden='true' />
          {t('userMenu.logout')}
        </AppMenuAtom.Item>
      </AppMenuAtom.Content>
    </AppMenuAtom>
  );
}
