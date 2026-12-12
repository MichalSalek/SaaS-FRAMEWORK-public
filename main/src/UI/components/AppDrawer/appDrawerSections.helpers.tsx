// UI/components/AppDrawer/appDrawerSections.helpers.tsx
// Drawer entries both roles share: salon invitations, the support pair and the booking entry.

import {
  CalendarDotsIcon,
  BugBeetleIcon,
  ChatCircleDotsIcon,
  EnvelopeSimpleOpenIcon,
} from '@phosphor-icons/react';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type { DrawerItem, DrawerTranslator } from './appDrawerSections';

/**
 * „Zaproszenia do salonu”. The invitation is addressed to the PERSON, so both
 * role variants carry it. Contract of `salonInvitations`:
 *   n > 0 → item with a badge of n;
 *   null  → item WITHOUT a badge: the read failed, the count is unknown, and the
 *           screen (which shows the error with a retry) must stay reachable;
 *   0     → no item (nothing pending, or not known yet).
 */
export function salonInvitationsItems(
  t: DrawerTranslator,
  salonInvitations: number | null
): DrawerItem[] {
  if (salonInvitations === 0) {
    return [];
  }
  return [
    {
      label: t('drawer.user.salonInvitations'),
      icon: <EnvelopeSimpleOpenIcon size={18} />,
      path: ROUTES_FRONT.SALON_INVITATIONS,
      ...(salonInvitations !== null ? { badgeCount: salonInvitations } : {}),
    },
  ];
}

/**
 * „Pomoc” + „Zgłoś błąd lub pomysł”, the same pair for both roles. „Pomoc”
 * carries the number of support threads with a reply the user has not opened
 * (0 or unknown = no badge). The second entry opens the new-request form
 * directly (owner: reporting a bug must not start with a search
 * through the help screen).
 */
export function supportItems(
  t: DrawerTranslator,
  unreadSupport: number
): DrawerItem[] {
  return [
    {
      label: t('menu.helpCenter'),
      icon: <ChatCircleDotsIcon size={18} />,
      path: ROUTES_FRONT.SUPPORT,
      badgeCount: unreadSupport,
    },
    {
      label: t('drawer.user.reportBugOrIdea'),
      icon: <BugBeetleIcon size={18} />,
      path: ROUTES_FRONT.SUPPORT_NEW,
    },
  ];
}

/** "Kalendarz" (stylist) or "Twoje wizyty" (client); no entry while booking is off. */
export function bookingItems(
  t: DrawerTranslator,
  bookingEnabled: boolean,
  labelKey: 'drawer.user.calendar' | 'drawer.user.myAppointments'
): DrawerItem[] {
  return bookingEnabled
    ? [
        {
          label: t(labelKey),
          icon: <CalendarDotsIcon size={18} />,
          path: ROUTES_FRONT.APPOINTMENTS,
        },
      ]
    : [];
}
