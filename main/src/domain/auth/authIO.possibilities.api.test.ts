// Exchange call: the PKCE verifier of a native OAuth login rides along and is removed afterwards.
import { beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';

import { mswServer } from '../../test-utils/msw/server';
import { exchangeAuthCode_IO } from './authIO.possibilities.api';
import { STORAGE_KEYS } from '../../application/client-device-storage/storage-keys.config';

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CODE = 'a'.repeat(64);

let bodies: unknown[] = [];

const answer = (status: number): void => {
  mswServer.use(
    http.post('*/api/auth/exchange-code', async ({ request }) => {
      bodies.push(await request.json());
      return status === 200
        ? HttpResponse.json(
            { event: 'LOGIN_TOKEN_EXCHANGED', data: null },
            { headers: { authorization: 'session-token' } }
          )
        : HttpResponse.json(
            { event: 'LOGIN_TOKEN_EXCHANGE_FAILED', data: null },
            { status }
          );
    })
  );
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  bodies = [];
});

describe('exchangeAuthCode_IO verifier', () => {
  it('sends the stored verifier and removes it after a successful exchange', async () => {
    localStorage.setItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER, VERIFIER);
    answer(200);
    expect(await exchangeAuthCode_IO(CODE)).toBe('session-token');
    expect(bodies).toEqual([{ authCode: CODE, codeVerifier: VERIFIER }]);
    expect(localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER)).toBeNull();
  });

  it('removes it after a failed exchange too', async () => {
    localStorage.setItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER, VERIFIER);
    answer(404);
    expect(await exchangeAuthCode_IO(CODE)).toBeNull();
    expect(bodies).toEqual([{ authCode: CODE, codeVerifier: VERIFIER }]);
    expect(localStorage.getItem(STORAGE_KEYS.NATIVE_OAUTH_VERIFIER)).toBeNull();
  });

  it('sends no codeVerifier when this WebView started no native login', async () => {
    answer(200);
    expect(await exchangeAuthCode_IO(CODE)).toBe('session-token');
    expect(bodies).toEqual([{ authCode: CODE }]);
  });
});
