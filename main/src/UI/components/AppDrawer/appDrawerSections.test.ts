import { describe, expect, it } from 'vitest';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import {
  getClientSections,
  getStylistSections,
  type DrawerSection,
} from './appDrawerSections';

const t = (key: string): string => key;
const logout = (): void => undefined;

function invitationItem(sections: DrawerSection[]) {
  return sections
    .flatMap(section => section.items)
    .find(item => item.path === ROUTES_FRONT.SALON_INVITATIONS);
}

describe('salon invitations drawer item', () => {
  it('is absent in both roles while nothing is pending', () => {
    expect(
      invitationItem(getStylistSections(t, logout, { salonInvitations: 0 }))
    ).toBe(undefined);
    expect(
      invitationItem(getClientSections(t, logout, { salonInvitations: 0 }))
    ).toBe(undefined);
  });

  it('shows with a count badge for a stylist', () => {
    const item = invitationItem(
      getStylistSections(t, logout, { salonInvitations: 2 })
    );
    expect(item?.badgeCount).toBe(2);
    expect(item?.label).toBe('drawer.user.salonInvitations');
  });

  it('stays without a badge when the read failed (count unknown)', () => {
    for (const item of [
      invitationItem(getStylistSections(t, logout, { salonInvitations: null })),
      invitationItem(getClientSections(t, logout, { salonInvitations: null })),
    ]) {
      expect(item?.path).toBe(ROUTES_FRONT.SALON_INVITATIONS);
      expect(item?.badgeCount).toBe(undefined);
    }
  });

  it('shows with a count badge in client mode too', () => {
    expect(
      invitationItem(getClientSections(t, logout, { salonInvitations: 1 }))
        ?.badgeCount
    ).toBe(1);
  });
});

describe('support drawer items', () => {
  const variants = (unreadSupport: number) => [
    getStylistSections(t, logout, { unreadSupport }),
    getClientSections(t, logout, { unreadSupport }),
  ];

  it('„Zgłoś błąd lub pomysł” sits right after „Pomoc” in both roles', () => {
    for (const sections of variants(0)) {
      const items = sections.flatMap(section => section.items);
      const helpIndex = items.findIndex(
        item => item.path === ROUTES_FRONT.SUPPORT
      );
      expect(helpIndex).toBeGreaterThan(-1);
      expect(items[helpIndex + 1]?.path).toBe(ROUTES_FRONT.SUPPORT_NEW);
      expect(items[helpIndex + 1]?.label).toBe('drawer.user.reportBugOrIdea');
    }
  });

  it('„Pomoc” carries the unread support count, the report entry never does', () => {
    for (const sections of variants(3)) {
      const items = sections.flatMap(section => section.items);
      expect(
        items.find(item => item.path === ROUTES_FRONT.SUPPORT)?.badgeCount
      ).toBe(3);
      expect(
        items.find(item => item.path === ROUTES_FRONT.SUPPORT_NEW)?.badgeCount
      ).toBe(undefined);
    }
  });
});

describe('salon setup ownership in the drawer', () => {
  const setup = (owner: boolean, enabled = true) =>
    getStylistSections(t, logout, {
      salonStaffEnabled: enabled,
      salonOwner: owner,
    })
      .flatMap(section => section.items)
      .find(
        item =>
          item.path === `${ROUTES_FRONT.STYLIST_PROFILE_MANAGE}?profile=salon`
      );

  it('shows the setup to an owner and keeps inherited team access separate', () => {
    expect(setup(true)?.label).toBe('components.salonSetupEntry.title');
    expect(setup(false)).toBeUndefined();
  });

  it('respects the salon feature switch for owners too', () => {
    expect(setup(true, false)).toBeUndefined();
  });
});

describe('discovery drawer items while Explore is parked', () => {
  // The drawer no longer filters on EXPLORE_ENABLED: with the flag off /app/stylists redirects
  // to the "coming soon" teaser, so both roles keep their entry and nothing is hidden.
  const paths = (sections: DrawerSection[]) =>
    sections.flatMap(section => section.items).map(item => item.path);

  it('a stylist keeps „Przeglądaj stylistki”', () => {
    expect(paths(getStylistSections(t, logout))).toContain(
      ROUTES_FRONT.STYLISTS
    );
  });

  it('a client keeps „Przeglądaj stylistki”, next to her favourites', () => {
    const sections = getClientSections(t, logout);
    expect(paths(sections)).toContain(ROUTES_FRONT.STYLISTS);
    expect(paths(sections)).toContain(ROUTES_FRONT.FAVORITES);
  });
});

describe('booking drawer items', () => {
  const calendarItems = (sections: DrawerSection[]) =>
    sections
      .flatMap(section => section.items)
      .filter(item => item.path === ROUTES_FRONT.APPOINTMENTS);

  it('are absent in both roles while booking is off (the default)', () => {
    expect(calendarItems(getStylistSections(t, logout))).toEqual([]);
    expect(calendarItems(getClientSections(t, logout))).toEqual([]);
    expect(
      calendarItems(getStylistSections(t, logout, { bookingEnabled: false }))
    ).toEqual([]);
  });

  it('are "Kalendarz" for a stylist and "Twoje wizyty" for a client when on', () => {
    const stylist = calendarItems(
      getStylistSections(t, logout, { bookingEnabled: true })
    );
    const client = calendarItems(
      getClientSections(t, logout, { bookingEnabled: true })
    );
    expect(stylist.map(item => item.label)).toEqual(['drawer.user.calendar']);
    expect(client.map(item => item.label)).toEqual([
      'drawer.user.myAppointments',
    ]);
  });

  it('do not disturb the other options', () => {
    const items = getStylistSections(t, logout, {
      bookingEnabled: true,
      unreadMessages: 4,
    }).flatMap(section => section.items);
    expect(
      items.find(item => item.path === ROUTES_FRONT.MESSAGES)?.badgeCount
    ).toBe(4);
  });
});
