import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * PKCE-style (RFC 7636, SHA-256) binding of the native OAuth exchange code to the WebView that
 * started the login. Pure helpers: the start endpoint validates and embeds the challenge, the
 * after-hook takes it out of the redirect, the bridge stores it and checks the verifier.
 */

/**
 * Query param that carries the challenge inside the callbackURL Better Auth keeps in its state.
 * The callbackURL is built by the start endpoint, so the value is server-controlled; the
 * after-hook strips it before the redirect reaches the deep link.
 */
export const NATIVE_CHALLENGE_PARAM = 'nativeChallenge';

/** Only SHA-256 is accepted; `plain` would put the secret itself on the wire. */
export const NATIVE_CHALLENGE_METHOD = 'S256';

// base64url(SHA-256) is always 43 chars without padding.
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
// RFC 7636 §4.1: 43..128 unreserved chars (the app sends 43, from 32 random bytes).
const VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;

export const isValidNativeChallenge = (value: unknown): value is string =>
  typeof value === 'string' && CHALLENGE_PATTERN.test(value);

/** SHA-256: base64url(SHA-256(verifier)), no padding. */
export const computeNativeChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier, 'ascii').digest('base64url');

/** Constant-time check that `verifier` hashes to `challenge`. Any malformed input is false. */
export const verifyNativeChallenge = (
  verifier: unknown,
  challenge: string
): boolean => {
  if (typeof verifier !== 'string' || !VERIFIER_PATTERN.test(verifier)) {
    return false;
  }
  const expected = Buffer.from(challenge, 'utf8');
  const actual = Buffer.from(computeNativeChallenge(verifier), 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

/**
 * Remove the challenge param from a redirect Location (absolute or relative) and return it.
 * A Location that does not parse is returned untouched with no challenge. The value is NOT
 * validated here: a present-but-malformed (or empty) value must still bind the code (fail closed, nothing
 * can match it) instead of silently minting an unbound one.
 */
export const takeNativeChallenge = (
  location: string
): { location: string; challenge: string | null } => {
  const isAbsolute = /^[a-z][a-z0-9+.-]*:/i.test(location);
  let parsed: URL;
  try {
    parsed = new URL(location, 'https://relative.invalid');
  } catch {
    return { location, challenge: null };
  }
  if (!parsed.searchParams.has(NATIVE_CHALLENGE_PARAM)) {
    return { location, challenge: null };
  }
  const challenge = parsed.searchParams.get(NATIVE_CHALLENGE_PARAM);
  parsed.searchParams.delete(NATIVE_CHALLENGE_PARAM);
  return {
    location: isAbsolute
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}${parsed.hash}`,
    challenge,
  };
};
