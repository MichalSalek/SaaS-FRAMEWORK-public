/**
 * Minimum native wrapper version gate: pure decision helpers plus the two native touches (the
 * installed version through `@capacitor/app`, the update action through the `AppUpdate` plugin).
 *
 * DECISION: the gate is fail-soft in every direction. A config that was not read, an empty minimum,
 * a version nobody can parse, a platform other than android/ios or a failing `App.getInfo()` all mean
 * "no gate": a broken check must never lock a working app out. Versions compare numerically as
 * `major.minor.patch` (a missing part is 0, a pre-release/build suffix is ignored), so 2.10.0 is
 * above 2.9.0, which a string comparison gets wrong. `App.getInfo()` works in every wrapper >= 2.0;
 * the `AppUpdate` plugin exists only in >= 2.1.0, so an older wrapper takes the URL path.
 * Test: src/application/platform/native-update.test.ts (covers the compare, the decision and the
 * update action fallbacks; not the Play flow on a device).
 */

import { stripLocalePrefix } from '@kernel/domain/routing/app-path.utils';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { openExternalUrl } from './browser';

export type NativeUpdatePlatform = 'android' | 'ios';

/** The public runtime-config slice that drives the gate (empty string = not set). */
export interface NativeUpdateConfig {
  minVersionAndroid: string;
  minVersionIos: string;
  updateUrl: string;
}

export interface InstalledNativeApp {
  platform: NativeUpdatePlatform;
  version: string;
}

export type ParsedVersion = readonly [number, number, number];

const VERSION_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/;

/** `2.1.0` / `v2.1` / `2.1.0-beta.1` → [2, 1, 0]; anything else → null. */
export function parseNativeVersion(raw: string): ParsedVersion | null {
  const match = VERSION_RE.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const part = (value: string | undefined): number =>
    value === undefined ? 0 : Number(value);
  const parsed: ParsedVersion = [
    part(match[1]),
    part(match[2]),
    part(match[3]),
  ];
  return parsed.every(Number.isSafeInteger) ? parsed : null;
}

/** Negative when a < b, 0 when equal, positive when a > b. */
export function compareNativeVersions(
  a: ParsedVersion,
  b: ParsedVersion
): number {
  for (let index = 0; index < 3; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/**
 * True only when the installed version is confirmed BELOW the platform's minimum.
 * Every unknown (no config, empty minimum, unparsable value) is false.
 */
export function isNativeUpdateRequired(
  installed: InstalledNativeApp | null,
  config: NativeUpdateConfig | null
): boolean {
  if (installed === null || config === null) {
    return false;
  }
  const minimum =
    installed.platform === 'android'
      ? config.minVersionAndroid
      : config.minVersionIos;
  if (minimum.trim() === '') {
    return false;
  }
  const installedParsed = parseNativeVersion(installed.version);
  const minimumParsed = parseNativeVersion(minimum);
  if (installedParsed === null || minimumParsed === null) {
    return false;
  }
  return compareNativeVersions(installedParsed, minimumParsed) < 0;
}

/** Where "Update" leads when Play has no immediate update to run. */
export interface NativeUpdateTarget {
  href: string;
  sameOrigin: boolean;
  /** Pathname for a same-origin target (the gate leaves that page usable); null for external. */
  pathname: string | null;
}

/**
 * `NATIVE_UPDATE_URL` (or `/get-app`) resolved against this origin. A same-origin URL opens in
 * place; any other must be https (an admin typo such as `javascript:` or `http:` falls back to the
 * default page, never to the WebView).
 */
export function resolveNativeUpdateTarget(
  updateUrl: string,
  origin: string
): NativeUpdateTarget {
  const fallback = (): NativeUpdateTarget => ({
    href: new URL(ROUTES_FRONT.GET_APP, origin).toString(),
    sameOrigin: true,
    pathname: ROUTES_FRONT.GET_APP,
  });
  const raw = updateUrl.trim();
  if (raw === '') {
    return fallback();
  }
  try {
    const url = new URL(raw, origin);
    if (url.origin === new URL(origin).origin) {
      return { href: url.toString(), sameOrigin: true, pathname: url.pathname };
    }
    if (url.protocol === 'https:') {
      return { href: url.toString(), sameOrigin: false, pathname: null };
    }
  } catch {
    // Unparsable admin value: use the default page.
  }
  return fallback();
}

const normalizePath = (path: string): string =>
  stripLocalePrefix(path).replace(/\/+$/, '') || '/';

/**
 * True when the visitor already stands on the page the update button leads to (`/get-app` by
 * default): the gate must leave that page usable, or "Update" would navigate under its own cover.
 */
export function isNativeUpdateTargetPage(
  asPath: string,
  target: NativeUpdateTarget
): boolean {
  if (target.pathname === null) {
    return false;
  }
  const current = asPath.split(/[?#]/)[0] ?? '';
  return normalizePath(current) === normalizePath(target.pathname);
}

/**
 * Installed wrapper version and platform, or null outside a native wrapper / on any failure.
 * `Capacitor.getPlatform()` is the authority for the platform (not the `?platform=` URL marker).
 */
export async function readInstalledNativeApp(): Promise<InstalledNativeApp | null> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) {
      return null;
    }
    const platform = Capacitor.getPlatform();
    if (platform !== 'android' && platform !== 'ios') {
      return null;
    }
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    return { platform, version: info.version };
  } catch {
    return null;
  }
}

// Mirrors @capawesome/capacitor-app-update (not a dependency here: the plugin is reached through
// the wrapper's remote bridge only, like the other registerPlugin plugins).
const UPDATE_AVAILABLE = 2;
const UPDATE_IN_PROGRESS = 3;

interface AppUpdatePlugin {
  getAppUpdateInfo(): Promise<{
    updateAvailability: number;
    immediateUpdateAllowed?: boolean;
  }>;
  performImmediateUpdate(): Promise<unknown>;
}

/** Runs the Play immediate update when one is offered. True = the update flow was started. */
async function tryImmediatePlayUpdate(): Promise<boolean> {
  try {
    const { Capacitor, registerPlugin } = await import('@capacitor/core');
    if (!Capacitor.isPluginAvailable('AppUpdate')) {
      return false;
    }
    // Capacitor proxies answer every property (thenable): never return the plugin from here.
    const plugin = registerPlugin<AppUpdatePlugin>('AppUpdate');
    const info = await plugin.getAppUpdateInfo();
    const offered =
      info.updateAvailability === UPDATE_AVAILABLE ||
      info.updateAvailability === UPDATE_IN_PROGRESS;
    if (!offered || info.immediateUpdateAllowed === false) {
      return false;
    }
    await plugin.performImmediateUpdate();
    return true;
  } catch {
    // Any plugin error (no Play, sideloaded APK, user cancelled, older wrapper): use the URL.
    return false;
  }
}

/**
 * The "Update" button: Play immediate update when available, else the update URL (same origin in
 * place, external through the shared Browser helper).
 */
export async function startNativeUpdate(updateUrl: string): Promise<void> {
  if (await tryImmediatePlayUpdate()) {
    return;
  }
  const target = resolveNativeUpdateTarget(updateUrl, window.location.origin);
  if (target.sameOrigin) {
    window.location.assign(target.href);
    return;
  }
  await openExternalUrl(target.href);
}
