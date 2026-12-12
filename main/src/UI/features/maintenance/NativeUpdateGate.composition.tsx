// NativeUpdateGate: app-wide blocking screen for a native wrapper older than the minimum version
// set in the admin runtime config (NATIVE_MIN_VERSION_ANDROID / _IOS). Mounted in _app next to
// MaintenanceGate; it renders nothing on the web, in a current wrapper and whenever the check
// cannot be answered (DECISION in application/platform/native-update.ts: fail-soft).
//
// DECISION: the screen is an overlay, not a redirect: a redirect would be lost on the next
// navigation and would need an always-open route list. The page under it keeps rendering but is
// covered and not reachable by touch. The update target page (`/get-app` by default) is exempt, or
// "Update" would navigate under its own cover. The minimum is public config on purpose (see
// runtime-config.config.ts), so the check needs no login.

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslations } from 'next-intl';
import { BrandLockupMolecule } from '../../components/BrandLockup/BrandLockup.molecule';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { AppModalShellAtom } from '../../primitives/AppModalShell.atom';
import {
  isNativeUpdateRequired,
  isNativeUpdateTargetPage,
  readInstalledNativeApp,
  resolveNativeUpdateTarget,
  startNativeUpdate,
} from '../../../application/platform/native-update';
import type { InstalledNativeApp } from '../../../application/platform/native-update';
import { useNativeUpdateRequirement } from './hooks/useMaintenanceMessage';
import styles from './NativeUpdateGate.module.css';

export function NativeUpdateGateComposition() {
  const t = useTranslations('layout.nativeUpdate');
  const config = useNativeUpdateRequirement();
  const { asPath } = useRouter();
  const [installed, setInstalled] = useState<InstalledNativeApp | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const bodyId = useId();

  // Ask the wrapper for its version only when some minimum is set: web visitors and an empty
  // config never load the native modules.
  const hasMinimum =
    config !== null &&
    (config.minVersionAndroid.trim() !== '' ||
      config.minVersionIos.trim() !== '');

  useEffect(() => {
    if (!hasMinimum) {
      return;
    }
    let cancelled = false;
    void readInstalledNativeApp().then(app => {
      if (!cancelled) {
        setInstalled(app);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasMinimum]);

  if (config === null || !isNativeUpdateRequired(installed, config)) {
    return null;
  }
  const target = resolveNativeUpdateTarget(
    config.updateUrl,
    window.location.origin
  );
  if (isNativeUpdateTargetPage(asPath, target)) {
    return null;
  }

  const onUpdate = (): void => {
    if (busy) {
      return;
    }
    setBusy(true);
    void startNativeUpdate(config.updateUrl).finally(() => setBusy(false));
  };

  return (
    <AppModalShellAtom
      variant='fullscreen'
      role='alertdialog'
      labelledById={titleId}
      describedById={bodyId}
      inert='app-root'
      scrollLock
      portal
      className={styles.screen}>
      <div className={styles.card}>
        <BrandLockupMolecule
          className={styles.brandLockup}
          markClassName={styles.brandMark}
        />
        <h1 id={titleId} className={styles.heading}>
          {t('title')}
        </h1>
        <p id={bodyId} className={styles.body}>
          {t('body')}
        </p>
        <ButtonAtom
          variant='primary'
          size='lg'
          loading={busy}
          onClick={onUpdate}>
          {t('button')}
        </ButtonAtom>
      </div>
    </AppModalShellAtom>
  );
}
