// web-1/src/application/auth/better-auth/google-provider.config.ts
//
// Google social-provider options. Split out of better-auth.config.ts so the rationale sits next
// to the option and a unit test can build the real authorization URL without the auth runtime.

/**
 * DECISION: Google login always sends `prompt=select_account`. Without it Google silently signs in
 * the browser's only Google web session (phone browser or the external OAuth tab of the Android
 * app), so a user with several accounts on the device cannot pick one. `consent` stays out: we use
 * Google only for identity and never call Google APIs with stored refresh tokens, so forcing the
 * consent screen on every login would add friction for nothing.
 * Test: web-1/src/application/auth/better-auth/google-provider.config.test.ts (covers the URL param).
 */
export const buildGoogleProviderOptions = (
  clientId: string,
  clientSecret: string
): { clientId: string; clientSecret: string; prompt: 'select_account' } => ({
  clientId,
  clientSecret,
  prompt: 'select_account',
});
