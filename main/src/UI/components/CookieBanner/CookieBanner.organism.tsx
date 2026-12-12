import { useEffect, useId, useRef, useState } from 'react';
import { AppLinkAtom as Link } from '../AppLink/AppLink.atom';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { CookieIcon, XIcon } from '@phosphor-icons/react';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { ButtonAtom } from '../Button/Button.atom';
import { TypographyAtom } from '../Typography/Typography.atom';
import { ToggleAtom } from '../Toggle/Toggle.atom';
import { useCookieConsentStore } from '../../../application/stores/cookieConsent.store';
import { useAuth } from '../../contexts/AuthContext.composition';
import { useHydrated } from '../../hooks/useHydrated';
import { useScrollLock } from '../../hooks/useScrollLock';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import styles from './CookieBanner.module.css';

// DECISION: while the banner is shown a dark scrim dims the whole page, scroll is locked and focus
// stays in the banner, so the visitor closes it with a choice instead of reading around it. It
// replaced the scroll-away tab: the buyer test of 2026-12-06 found the bar covering the first screen,
// and a tucked bar never got a decision. The policy pages the banner links to stay readable: there
// it shows without the scrim. (owner)
// aria-modal-focus-trap-allow: a fixed bottom bar in the page tree, not a portal dialog; it uses the
// shared useFocusTrap (container focus, inert background), which is the AppModalShell contract.
const POLICY_PAGES: readonly string[] = [
  ROUTES_FRONT.PRIVACY,
  ROUTES_FRONT.COOKIES,
  ROUTES_FRONT.TERMS,
];

/**
 * CookieBanner — GDPR / RODO consent banner for logged-out visitors.
 *
 * Renders only when `consent === null`, behind a `mounted` gate (Zustand persist rehydrates on
 * the client only); the decision persists in localStorage. Opt-OUT model (owner): analytics is
 * pre-checked, "Tylko niezbędne" turns it off, marketing = false (no ad pixels).
 * DECISION: the collapsed bar uses colors INVERTED to the theme; the expanded panel returns to the
 * normal surface. "Akceptuję wszystkie" is the only filled button. (owner)
 */
export function CookieBannerOrganism() {
  const mounted = useHydrated();
  const [expanded, setExpanded] = useState(false);
  // Opt-OUT: analytics is active by default, so its toggle is pre-checked.
  const [analytics, setAnalytics] = useState(true);
  const [marketing, setMarketing] = useState(false);
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const categoriesId = useId();
  const t = useTranslations('cookieBanner');
  // „Dostosuj" and „Zwiń" are TWO different buttons swapped in place: a click unmounted the
  // focused button, focus fell to <body> and the keyboard restarted from the top of the page.
  // After the switch focus goes to the button that took its place (only after a user action, not
  // on mount).
  const customizeBtnRef = useRef<HTMLButtonElement>(null);
  const collapseBtnRef = useRef<HTMLButtonElement>(null);
  const toggledByUser = useRef(false);
  useEffect(() => {
    if (!toggledByUser.current) {
      return;
    }
    toggledByUser.current = false;
    (expanded ? collapseBtnRef : customizeBtnRef).current?.focus();
  }, [expanded]);

  const consent = useCookieConsentStore(state => state.consent);
  const acceptAll = useCookieConsentStore(state => state.acceptAll);
  const acceptNecessary = useCookieConsentStore(state => state.acceptNecessary);
  const setConsent = useCookieConsentStore(state => state.setConsent);
  const { isLoggedIn } = useAuth();

  const { pathname } = useRouter();
  const visible = mounted && !isLoggedIn && consent === null;
  const modal = visible && !POLICY_PAGES.includes(pathname);
  useScrollLock(modal);

  // Modal focus: the shared trap moves focus into the banner, keeps Tab inside and makes the page
  // behind it inert. No Escape handler: closing needs a consent choice.
  useFocusTrap(dialogRef, {
    active: modal,
    initialFocus: 'container',
    inert: true,
  });

  const handleSave = () => {
    setConsent({ analytics, marketing });
  };

  const toggleExpanded = () => {
    toggledByUser.current = true;
    setExpanded(prev => !prev);
  };

  // DECISION: the cookie banner shows ONLY to logged-out visitors (the public part of the app).
  // Opt-out model: analytics (PostHog + GTM/GA4/Clarity) runs from the first visit and the banner
  // exists for an explicit refusal ("tylko niezbędne") that stops further collection. Logged-in
  // users accept indirectly via terms + privacy policy (`static.privacy.sections.cookies`). (owner)
  // Logged-in users, SSR / pre-hydration (no mismatch) and a decided visitor: nothing renders.
  if (!visible) {
    return null;
  }

  return (
    <div className={styles.shell} data-expanded={expanded || undefined}>
      {modal && <div className={styles.scrim} aria-hidden='true' />}
      <div
        ref={dialogRef}
        role='dialog'
        aria-modal={modal}
        aria-labelledby={headingId}
        tabIndex={-1}
        className={styles.banner}>
        <div
          className={`${styles.inner} ${expanded ? (styles.innerExpanded ?? '') : ''}`}>
          <div className={styles.textCol}>
            <div className={styles.header}>
              <div className={styles.headingRow}>
                <CookieIcon
                  size={24}
                  weight='duotone'
                  className={styles.icon}
                  aria-hidden='true'
                />
                <TypographyAtom
                  variant='h4'
                  id={headingId}
                  className={styles.heading}>
                  {t('title')}
                </TypographyAtom>
              </div>
              {expanded ? (
                <button
                  ref={collapseBtnRef}
                  type='button'
                  aria-label={t('collapseAriaLabel')}
                  aria-expanded='true'
                  aria-controls={categoriesId}
                  className={styles.closeBtn}
                  onClick={toggleExpanded}>
                  <XIcon size={20} aria-hidden='true' />
                </button>
              ) : (
                // Compactness: „Dostosuj" sits in the heading row, not in the actions row, which
                // frees a whole button row (~52px on mobile), and it belongs to the heading
                // semantically (it expands the panel, it does not give consent).
                <button
                  ref={customizeBtnRef}
                  type='button'
                  aria-expanded='false'
                  className={styles.customizeBtn}
                  onClick={toggleExpanded}>
                  {t('actions.customize')}
                </button>
              )}
            </div>

            <TypographyAtom variant='body2' className={styles.description}>
              {t.rich('description', {
                privacyLink: chunks => (
                  <Link
                    prefetch={false}
                    href={ROUTES_FRONT.PRIVACY}
                    className={styles.link}>
                    {chunks}
                  </Link>
                ),
                cookiesLink: chunks => (
                  <Link
                    prefetch={false}
                    href={ROUTES_FRONT.COOKIES}
                    className={styles.link}>
                    {chunks}
                  </Link>
                ),
              })}
            </TypographyAtom>

            {expanded && (
              <div id={categoriesId} className={styles.categories}>
                <div className={styles.category}>
                  <div className={styles.categoryHeader}>
                    <ToggleAtom
                      checked
                      disabled
                      label={t('categories.necessary.label')}
                      aria-label={t('categories.necessary.ariaLabel')}
                    />
                    <TypographyAtom
                      variant='caption'
                      className={styles.alwaysOn}>
                      {t('categories.necessary.alwaysOn')}
                    </TypographyAtom>
                  </div>
                  <TypographyAtom
                    variant='caption'
                    className={styles.categoryDesc}>
                    {t('categories.necessary.description')}
                  </TypographyAtom>
                </div>

                <div className={styles.category}>
                  <div className={styles.categoryHeader}>
                    <ToggleAtom
                      checked={analytics}
                      onChange={e => setAnalytics(e.target.checked)}
                      label={t('categories.analytics.label')}
                    />
                  </div>
                  <TypographyAtom
                    variant='caption'
                    className={styles.categoryDesc}>
                    {t('categories.analytics.description')}
                  </TypographyAtom>
                </div>

                <div className={styles.category}>
                  <div className={styles.categoryHeader}>
                    <ToggleAtom
                      checked={marketing}
                      onChange={e => setMarketing(e.target.checked)}
                      label={t('categories.marketing.label')}
                    />
                  </div>
                  <TypographyAtom
                    variant='caption'
                    className={styles.categoryDesc}>
                    {t('categories.marketing.description')}
                  </TypographyAtom>
                </div>
              </div>
            )}
          </div>

          <div className={styles.actions}>
            {expanded ? (
              <>
                <ButtonAtom
                  variant='text'
                  size='md'
                  onClick={acceptNecessary}
                  className={styles.actionBtn}>
                  {t('actions.acceptNecessary')}
                </ButtonAtom>
                <ButtonAtom
                  variant='primary'
                  size='md'
                  onClick={handleSave}
                  className={styles.actionBtn}>
                  {t('actions.save')}
                </ButtonAtom>
              </>
            ) : (
              <>
                <ButtonAtom
                  variant='text'
                  size='md'
                  onClick={acceptNecessary}
                  className={styles.actionBtn}>
                  {t('actions.acceptNecessary')}
                </ButtonAtom>
                <span className={styles.acceptNudge}>
                  <ButtonAtom
                    variant='primary'
                    size='md'
                    onClick={acceptAll}
                    className={styles.actionBtn}>
                    {t('actions.acceptAll')}
                  </ButtonAtom>
                </span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
