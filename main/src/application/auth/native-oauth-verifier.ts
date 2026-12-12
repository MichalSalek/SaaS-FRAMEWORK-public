// main/src/application/auth/native-oauth-verifier.ts
// PKCE-style (RFC 7636, SHA-256) binding of the native OAuth exchange code to THIS WebView.
//
// DECISION: the `nailfolio://` return hop can be intercepted by any app that registers the scheme,
// and the `authCode` in it would log that app in. So the WebView that taps "Sign in with Google"
// makes a random verifier, keeps it in localStorage on the frontend origin (it survives the trip
// through the external browser and a cold restart of the app) and sends only SHA-256(verifier) as
// `code_challenge` to the start endpoint. The backend binds the code to that challenge; the
// exchange must present the verifier, which no other app has. The exchange clears it either way.
// Web OAuth and magic link never create one.

import {
  deleteFromClientStorage,
  getFromClientStorage,
  setToClientStorage,
} from '../client-device-storage/clientStorage.possibilities.api';
import { STORAGE_KEYS } from '../client-device-storage/storage-keys.config';

/** Query params of the start URL; the only method the backend accepts. */
export const NATIVE_OAUTH_CHALLENGE_PARAM = 'code_challenge';
export const NATIVE_OAUTH_CHALLENGE_METHOD_PARAM = 'code_challenge_method';
export const NATIVE_OAUTH_CHALLENGE_METHOD = 'S256';

/** 32 random bytes, base64url: 43 chars (RFC 7636 §4.1 allows 43..128). */
const VERIFIER_BYTES = 32;
const VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** base64url without padding (RFC 4648 §5). */
export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

export function generateNativeOAuthVerifier(): string {
  return base64UrlEncode(
    crypto.getRandomValues(new Uint8Array(VERIFIER_BYTES))
  );
}

/** SHA-256: base64url(SHA-256(ASCII(verifier))). */
export async function computeNativeOAuthChallenge(
  verifier: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  return base64UrlEncode(new Uint8Array(digest));
}

/**
 * Create and store a fresh verifier, return its challenge for the start URL. The verifier is
 * written only after the challenge exists, so a failed digest leaves nothing behind. Starting
 * again replaces the previous verifier: only the latest started login can be redeemed.
 */
export async function beginNativeOAuthChallenge(): Promise<string> {
  const verifier = generateNativeOAuthVerifier();
  const challenge = await computeNativeOAuthChallenge(verifier);
  setToClientStorage({
    key: STORAGE_KEYS.NATIVE_OAUTH_VERIFIER,
    value: verifier,
  });
  return challenge;
}

/** The stored verifier, or null when this WebView started no native login (or it is malformed). */
export function readNativeOAuthVerifier(): string | null {
  const raw = getFromClientStorage({ key: STORAGE_KEYS.NATIVE_OAUTH_VERIFIER });
  return raw !== null && VERIFIER_PATTERN.test(raw) ? raw : null;
}

export function clearNativeOAuthVerifier(): void {
  deleteFromClientStorage({ key: STORAGE_KEYS.NATIVE_OAUTH_VERIFIER });
}

/** Start-URL query suffix (`&code_challenge=…&code_challenge_method=…`). */
export function buildNativeOAuthChallengeQuery(challenge: string): string {
  return (
    `&${NATIVE_OAUTH_CHALLENGE_PARAM}=${encodeURIComponent(challenge)}` +
    `&${NATIVE_OAUTH_CHALLENGE_METHOD_PARAM}=${NATIVE_OAUTH_CHALLENGE_METHOD}`
  );
}
