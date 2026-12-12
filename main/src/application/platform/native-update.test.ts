import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  isNative: true,
  platform: 'android',
  pluginAvailable: true,
  getInfo: vi.fn(),
  getAppUpdateInfo: vi.fn(),
  performImmediateUpdate: vi.fn(),
  openExternalUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => harness.isNative,
    getPlatform: () => harness.platform,
    isPluginAvailable: () => harness.pluginAvailable,
  },
  registerPlugin: () => ({
    getAppUpdateInfo: harness.getAppUpdateInfo,
    performImmediateUpdate: harness.performImmediateUpdate,
  }),
}));
vi.mock('@capacitor/app', () => ({ App: { getInfo: harness.getInfo } }));
vi.mock('./browser', () => ({ openExternalUrl: harness.openExternalUrl }));

import {
  compareNativeVersions,
  isNativeUpdateRequired,
  isNativeUpdateTargetPage,
  parseNativeVersion,
  readInstalledNativeApp,
  resolveNativeUpdateTarget,
  startNativeUpdate,
} from './native-update';
import type { NativeUpdateConfig } from './native-update';

const ORIGIN = 'https://nailfolio.app';
const config = (
  over: Partial<NativeUpdateConfig> = {}
): NativeUpdateConfig => ({
  minVersionAndroid: '2.1.0',
  minVersionIos: '2.1.0',
  updateUrl: '',
  ...over,
});

describe('parseNativeVersion', () => {
  it.each([
    ['2.1.0', [2, 1, 0]],
    ['v2.1', [2, 1, 0]],
    ['3', [3, 0, 0]],
    [' 2.10.4 ', [2, 10, 4]],
    ['2.1.0-beta.1', [2, 1, 0]],
    ['2.1.0+45', [2, 1, 0]],
  ])('parses %s', (raw, expected) => {
    expect(parseNativeVersion(raw)).toEqual(expected);
  });

  it.each([
    '',
    'abc',
    '2.x',
    '2..1',
    '-1.0.0',
    '2.1.0.4',
    '99999999999999999999.0.0',
  ])('rejects %j', raw => {
    expect(parseNativeVersion(raw)).toBeNull();
  });
});

describe('compareNativeVersions', () => {
  it('compares numerically, not as strings', () => {
    expect(compareNativeVersions([2, 10, 0], [2, 9, 0])).toBeGreaterThan(0);
    expect(compareNativeVersions([2, 0, 3], [2, 1, 0])).toBeLessThan(0);
    expect(compareNativeVersions([2, 1, 0], [2, 1, 0])).toBe(0);
    expect(compareNativeVersions([3, 0, 0], [2, 99, 99])).toBeGreaterThan(0);
  });
});

describe('isNativeUpdateRequired', () => {
  const android = (version: string) => ({
    platform: 'android' as const,
    version,
  });
  const ios = (version: string) => ({ platform: 'ios' as const, version });

  it('requires an update only when strictly below the platform minimum', () => {
    expect(isNativeUpdateRequired(android('2.0.3'), config())).toBe(true);
    expect(isNativeUpdateRequired(android('2.1.0'), config())).toBe(false);
    expect(isNativeUpdateRequired(android('2.1.1'), config())).toBe(false);
    expect(
      isNativeUpdateRequired(
        android('2.9.0'),
        config({ minVersionAndroid: '2.10.0' })
      )
    ).toBe(true);
  });

  it('uses the minimum of the running platform', () => {
    const cfg = config({ minVersionAndroid: '2.5.0', minVersionIos: '' });
    expect(isNativeUpdateRequired(android('2.1.0'), cfg)).toBe(true);
    expect(isNativeUpdateRequired(ios('2.1.0'), cfg)).toBe(false);
  });

  it('fails soft: no gate when anything is unknown', () => {
    expect(isNativeUpdateRequired(null, config())).toBe(false);
    expect(isNativeUpdateRequired(android('2.0.0'), null)).toBe(false);
    expect(
      isNativeUpdateRequired(
        android('2.0.0'),
        config({ minVersionAndroid: '' })
      )
    ).toBe(false);
    expect(
      isNativeUpdateRequired(
        android('2.0.0'),
        config({ minVersionAndroid: '   ' })
      )
    ).toBe(false);
    expect(
      isNativeUpdateRequired(
        android('2.0.0'),
        config({ minVersionAndroid: 'soon' })
      )
    ).toBe(false);
    expect(isNativeUpdateRequired(android('dev-build'), config())).toBe(false);
  });
});

describe('resolveNativeUpdateTarget / isNativeUpdateTargetPage', () => {
  it('defaults to /get-app on this origin', () => {
    const target = resolveNativeUpdateTarget('', ORIGIN);
    expect(target).toEqual({
      href: 'https://nailfolio.app/get-app',
      sameOrigin: true,
      pathname: '/get-app',
    });
  });

  it('keeps a same-origin absolute or relative URL in place', () => {
    expect(
      resolveNativeUpdateTarget('https://nailfolio.app/dl/app', ORIGIN)
    ).toMatchObject({ sameOrigin: true, pathname: '/dl/app' });
    expect(resolveNativeUpdateTarget('/dl/app', ORIGIN)).toMatchObject({
      sameOrigin: true,
      pathname: '/dl/app',
    });
  });

  it('sends a foreign https URL to the external browser', () => {
    expect(
      resolveNativeUpdateTarget(
        'https://play.google.com/store/apps/details?id=com.nailfolio.app',
        ORIGIN
      )
    ).toMatchObject({ sameOrigin: false, pathname: null });
  });

  it.each([
    'javascript:alert(1)',
    'http://evil.example/x',
    'intent://x#Intent;end',
    'https://',
  ])('falls back to /get-app for the unsafe or broken value %j', raw => {
    expect(resolveNativeUpdateTarget(raw, ORIGIN)).toMatchObject({
      sameOrigin: true,
      pathname: '/get-app',
    });
  });

  it('recognises the target page with locale prefix, query and trailing slash', () => {
    const target = resolveNativeUpdateTarget('', ORIGIN);
    expect(isNativeUpdateTargetPage('/get-app', target)).toBe(true);
    expect(
      isNativeUpdateTargetPage('/en/get-app?platform=android#x', target)
    ).toBe(true);
    expect(isNativeUpdateTargetPage('/get-app/', target)).toBe(true);
    expect(isNativeUpdateTargetPage('/app', target)).toBe(false);
    expect(isNativeUpdateTargetPage('/get-application', target)).toBe(false);
    expect(
      isNativeUpdateTargetPage(
        '/get-app',
        resolveNativeUpdateTarget('https://play.google.com/x', ORIGIN)
      )
    ).toBe(false);
  });
});

describe('readInstalledNativeApp', () => {
  beforeEach(() => {
    harness.isNative = true;
    harness.platform = 'android';
    harness.getInfo.mockReset();
  });

  it('reads platform and version in a native wrapper', async () => {
    harness.getInfo.mockResolvedValue({ version: '2.0.3' });
    await expect(readInstalledNativeApp()).resolves.toEqual({
      platform: 'android',
      version: '2.0.3',
    });
  });

  it('is null on the web, on an unknown platform and when getInfo fails', async () => {
    harness.isNative = false;
    await expect(readInstalledNativeApp()).resolves.toBeNull();
    harness.isNative = true;
    harness.platform = 'web';
    await expect(readInstalledNativeApp()).resolves.toBeNull();
    harness.platform = 'ios';
    harness.getInfo.mockRejectedValue(new Error('unavailable'));
    await expect(readInstalledNativeApp()).resolves.toBeNull();
  });
});

describe('startNativeUpdate', () => {
  const assign = vi.fn();

  beforeEach(() => {
    harness.pluginAvailable = true;
    harness.getAppUpdateInfo.mockReset();
    harness.performImmediateUpdate.mockReset();
    harness.openExternalUrl.mockClear();
    assign.mockReset();
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { origin: ORIGIN, assign },
    });
  });

  it('runs the Play immediate update when one is available', async () => {
    harness.getAppUpdateInfo.mockResolvedValue({
      updateAvailability: 2,
      immediateUpdateAllowed: true,
    });
    harness.performImmediateUpdate.mockResolvedValue({ code: 0 });
    await startNativeUpdate('');
    expect(harness.performImmediateUpdate).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
    expect(harness.openExternalUrl).not.toHaveBeenCalled();
  });

  it.each([
    ['no update offered', { updateAvailability: 1 }],
    [
      'immediate update not allowed',
      { updateAvailability: 2, immediateUpdateAllowed: false },
    ],
  ])(
    'opens the default page in place when Play has %s',
    async (_label, info) => {
      harness.getAppUpdateInfo.mockResolvedValue(info);
      await startNativeUpdate('');
      expect(harness.performImmediateUpdate).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith('https://nailfolio.app/get-app');
    }
  );

  it('falls back to the URL on any plugin error and on a missing plugin', async () => {
    harness.getAppUpdateInfo.mockRejectedValue(new Error('not from Play'));
    await startNativeUpdate('/dl/app');
    expect(assign).toHaveBeenCalledWith('https://nailfolio.app/dl/app');

    assign.mockReset();
    harness.pluginAvailable = false;
    await startNativeUpdate('');
    expect(harness.getAppUpdateInfo).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('https://nailfolio.app/get-app');

    harness.pluginAvailable = true;
    harness.getAppUpdateInfo.mockResolvedValue({ updateAvailability: 2 });
    harness.performImmediateUpdate.mockRejectedValue(new Error('cancelled'));
    assign.mockReset();
    await startNativeUpdate('');
    expect(assign).toHaveBeenCalledWith('https://nailfolio.app/get-app');
  });

  it('opens an external https URL through the Browser helper', async () => {
    harness.getAppUpdateInfo.mockResolvedValue({ updateAvailability: 1 });
    await startNativeUpdate('https://example.com/nailfolio.apk');
    expect(harness.openExternalUrl).toHaveBeenCalledWith(
      'https://example.com/nailfolio.apk'
    );
    expect(assign).not.toHaveBeenCalled();
  });
});
