import { describe, it, expect } from 'vitest';
import { google } from '@better-auth/core/social-providers';
import { buildGoogleProviderOptions } from './google-provider.config';

const buildAuthorizationUrl = async (
  options: Parameters<typeof google>[0]
): Promise<URL> =>
  google(options).createAuthorizationURL({
    state: 'state',
    codeVerifier: 'v'.repeat(43),
    redirectURI: 'https://api.example.test/api/auth/callback/google',
  });

describe('buildGoogleProviderOptions', () => {
  it('URL logowania Google wymusza wybór konta (prompt=select_account)', async () => {
    // Without the param Google silently signs in the browser's only Google
    // session (phone browser, the app's external OAuth tab), so a user with
    // several accounts on the device never sees the chooser.
    const url = await buildAuthorizationUrl(
      buildGoogleProviderOptions('client-id', 'client-secret')
    );
    expect(url.searchParams.get('prompt')).toBe('select_account');
  });

  it('nie wymusza ekranu zgody ani dostępu offline', async () => {
    // Google serves identity only; no stored refresh token is used, so
    // `consent` / `access_type=offline` would only add friction.
    const url = await buildAuthorizationUrl(
      buildGoogleProviderOptions('client-id', 'client-secret')
    );
    expect(url.searchParams.get('prompt')).not.toContain('consent');
    expect(url.searchParams.get('access_type')).toBeNull();
  });

  it('bez opcji prompt Better Auth nie dodaje parametru (stan sprzed poprawki)', async () => {
    const url = await buildAuthorizationUrl({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    expect(url.searchParams.has('prompt')).toBe(false);
  });
});
