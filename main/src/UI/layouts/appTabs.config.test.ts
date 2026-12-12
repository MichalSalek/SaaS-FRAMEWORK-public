import { describe, it, expect } from 'vitest';
import {
  ADMIN_TABS,
  CLIENT_TABS_BASE,
  STYLIST_TABS,
  UNRESOLVED_TABS,
  getClientTabs,
  getStylistTabs,
  getTabsForRole,
  isTabRootPath,
} from './appTabs.config';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';

describe('getTabsForRole', () => {
  it('returns the stylist tab set for role "stylist"', () => {
    expect(getTabsForRole('stylist', false)).toBe(STYLIST_TABS);
  });

  it('returns the calendar bar for a stylist when booking is enabled', () => {
    expect(getTabsForRole('stylist', false, true)).toBe(getStylistTabs(true));
    expect(getTabsForRole('stylist', false, true)).not.toBe(STYLIST_TABS);
  });

  it('leaves the other roles alone when booking is enabled', () => {
    expect(getTabsForRole('client', false, true)).toBe(CLIENT_TABS_BASE);
    expect(getTabsForRole('admin', false, true)).toBe(ADMIN_TABS);
  });

  it('returns the admin tab set for role "admin"', () => {
    expect(getTabsForRole('admin', false)).toBe(ADMIN_TABS);
  });

  it('returns the client base set for role "client" with explore off', () => {
    expect(getTabsForRole('client', false)).toBe(CLIENT_TABS_BASE);
  });

  it('swaps the Sessions tab for Explore when explore is enabled (client)', () => {
    const tabs = getTabsForRole('client', true);
    const keys = tabs.map(t => t.bottomNavKey);
    expect(keys).toContain('explore');
    expect(keys).not.toContain('sessions');
  });
});

describe('getTabsForRole with an unknown role', () => {
  it('never falls back to the client tabs', () => {
    const tabs = getTabsForRole(null, true);
    expect(tabs).toBe(UNRESOLVED_TABS);
    const keys = tabs.map(t => t.bottomNavKey).filter(Boolean);
    expect(keys).toEqual(['dashboard', 'more']);
  });

  it('keeps the five slots both role bars have, so nothing moves later', () => {
    expect(UNRESOLVED_TABS).toHaveLength(STYLIST_TABS.length);
    expect(UNRESOLVED_TABS).toHaveLength(CLIENT_TABS_BASE.length);
    expect(UNRESOLVED_TABS.filter(t => t.placeholder === true)).toHaveLength(3);
  });

  it('shows no back button while the tab set is unknown', () => {
    expect(isTabRootPath(UNRESOLVED_TABS, ROUTES_FRONT.GALLERY)).toBe(true);
    expect(isTabRootPath(UNRESOLVED_TABS, ROUTES_FRONT.USER_ACCOUNT)).toBe(
      true
    );
  });
});

describe('getStylistTabs', () => {
  it("keeps today's bar, the raised add-photo disc included, while booking is off", () => {
    const tabs = getStylistTabs(false);
    expect(tabs).toBe(STYLIST_TABS);
    expect(tabs.map(t => t.bottomNavKey)).toEqual([
      'dashboard',
      'myGallery',
      'addPhoto',
      'qrCode',
      'more',
    ]);
    expect(tabs.filter(t => t.elevated === true)).toHaveLength(1);
  });

  it('is Pulpit, Kalendarz, Galeria, QR, Wiecej with booking on, and no disc', () => {
    const tabs = getStylistTabs(true);
    expect(tabs.map(t => t.bottomNavKey)).toEqual([
      'dashboard',
      'calendar',
      'myGallery',
      'qrCode',
      'more',
    ]);
    expect(tabs.some(t => t.elevated === true)).toBe(false);
    expect(tabs.find(t => t.bottomNavKey === 'calendar')?.path).toBe(
      ROUTES_FRONT.APPOINTMENTS
    );
  });

  it('keeps five slots in both states, so the bar does not change width', () => {
    expect(getStylistTabs(true)).toHaveLength(getStylistTabs(false).length);
  });
});

describe('getClientTabs', () => {
  it('keeps Sessions and omits Explore when disabled', () => {
    const keys = getClientTabs(false).map(t => t.bottomNavKey);
    expect(keys).toContain('sessions');
    expect(keys).not.toContain('explore');
  });

  it('replaces exactly the Sessions slot with Explore when enabled (length stable)', () => {
    const off = getClientTabs(false);
    const on = getClientTabs(true);
    expect(on).toHaveLength(off.length);
    const onKeys = on.map(t => t.bottomNavKey);
    expect(onKeys).toContain('explore');
    expect(onKeys).not.toContain('sessions');
    // Only the sessions→explore slot changed; every other tab is untouched.
    expect(on.filter(t => t.bottomNavKey !== 'explore')).toEqual(
      off.filter(t => t.bottomNavKey !== 'sessions')
    );
  });
});

describe('isTabRootPath', () => {
  it('treats /app as a root for every role, the admin tab set included', () => {
    expect(isTabRootPath(STYLIST_TABS, ROUTES_FRONT.APP)).toBe(true);
    expect(isTabRootPath(getClientTabs(true), ROUTES_FRONT.APP)).toBe(true);
    expect(isTabRootPath(ADMIN_TABS, ROUTES_FRONT.APP)).toBe(true);
  });

  it("treats each of the role's tab destinations as a root", () => {
    for (const path of [
      ROUTES_FRONT.GALLERY,
      ROUTES_FRONT.PAIRING,
      ROUTES_FRONT.GALLERY_UPLOAD_ASSET,
    ]) {
      expect(isTabRootPath(STYLIST_TABS, path)).toBe(true);
    }
    for (const path of [
      ROUTES_FRONT.EXPLORE,
      ROUTES_FRONT.FAVORITES,
      ROUTES_FRONT.PAIRING,
    ]) {
      expect(isTabRootPath(getClientTabs(true), path)).toBe(true);
    }
  });

  it('treats the calendar as a root only on the booking bar', () => {
    expect(isTabRootPath(getStylistTabs(true), ROUTES_FRONT.APPOINTMENTS)).toBe(
      true
    );
    expect(isTabRootPath(STYLIST_TABS, ROUTES_FRONT.APPOINTMENTS)).toBe(false);
    // Add photo is a pushed screen once its tab is gone.
    expect(
      isTabRootPath(getStylistTabs(true), ROUTES_FRONT.GALLERY_UPLOAD_ASSET)
    ).toBe(false);
  });

  it('follows the live tab set: Sessions is a root only while it is a tab', () => {
    expect(
      isTabRootPath(getClientTabs(false), ROUTES_FRONT.CLIENT_SESSIONS)
    ).toBe(true);
    expect(
      isTabRootPath(getClientTabs(true), ROUTES_FRONT.CLIENT_SESSIONS)
    ).toBe(false);
  });

  it("is role-scoped: another role's tab is a pushed screen", () => {
    // Explore is a client tab; a stylist reaches it from the drawer.
    expect(isTabRootPath(STYLIST_TABS, ROUTES_FRONT.EXPLORE)).toBe(false);
    expect(isTabRootPath(getClientTabs(true), ROUTES_FRONT.GALLERY)).toBe(
      false
    );
  });

  it('matches exactly: a screen below a tab keeps its back button', () => {
    expect(isTabRootPath(STYLIST_TABS, ROUTES_FRONT.STYLIST_GALLERY)).toBe(
      false
    );
    expect(isTabRootPath(STYLIST_TABS, ROUTES_FRONT.USER_ACCOUNT)).toBe(false);
  });
});
