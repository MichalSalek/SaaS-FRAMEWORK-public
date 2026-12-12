import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  isNativeApp: true,
  openExternalUrl: vi.fn((_url: string, _options?: unknown) =>
    Promise.resolve()
  ),
  signInSocial: vi.fn((_input: unknown) =>
    Promise.resolve({ error: null as { message?: string } | null })
  ),
}));

vi.mock('./better-auth-client', () => ({
  authClient: { signIn: { social: h.signInSocial } },
}));
vi.mock('../platform/platform.detection', () => ({
  detectPlatform: () => ({ isNativeApp: h.isNativeApp }),
}));
vi.mock('../environment/backend-url', () => ({
  buildBackendBaseUrl: () => 'https://api.example.test',
}));
vi.mock('../platform/browser', () => ({ openExternalUrl: h.openExternalUrl }));
vi.mock('../error-debugger/errorHandler.possibilities.api', () => ({
  reportIssueFrontend: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));

import { signInWithSocial } from './social-signin';
import { computeNativeOAuthChallenge } from './native-oauth-verifier';
import { STORAGE_KEYS } from '../client-device-storage/storage-keys.config';

const TARGET = {
  returnPath: '/en/app',
  callbackURL: 'https://nailfolio.app/en/app',
  errorCallbackURL: 'https://nailfolio.app/en/user/login',
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.openExternalUrl.mockClear();
  h.signInSocial.mockClear();
  h.isNativeApp = true;
});

describe('signInWithSocial (native PKCE)', () => {
  it('opens the start URL with an S256 challenge of the stored verifier', async () => {
    expect(await signInWithSocial('google', TARGET)).toEqual({});

    const startUrl = new URL(String(h.openExternalUrl.mock.calls[0]?.[0]));
    expect(startUrl.origin + startUrl.pathname).toBe(
      'https://api.example.test/api/auth/native-oauth-start/google'
    );
    expect(startUrl.searchParams.get('callbackURL')).toBe('/en/app');
    expect(startUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const challenge = startUrl.searchParams.get('code_challenge');
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const verifier = localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await computeNativeOAuthChallenge(verifier ?? '')).toBe(challenge);
    // Only the hash leaves the WebView.
    expect(startUrl.href).not.toContain(verifier ?? 'unreachable');
  });

  it('web sign-in creates no verifier and sends no challenge', async () => {
    h.isNativeApp = false;
    await signInWithSocial('google', TARGET);
    expect(h.openExternalUrl).not.toHaveBeenCalled();
    expect(h.signInSocial).toHaveBeenCalledWith({
      provider: 'google',
      callbackURL: TARGET.callbackURL,
      errorCallbackURL: TARGET.errorCallbackURL,
    });
    expect(localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER)).toBeNull();
  });
});
