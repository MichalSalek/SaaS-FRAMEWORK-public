import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/cors/cors.config', () => ({
  CORS_ALLOWED_ORIGINS: [],
}));

vi.mock('@app/environment/environment.config', () => ({
  ENV_VARS: {
    FRONTEND_PUBLIC_DOMAIN: 'front.example.test',
    FRONTEND_PUBLIC_PORT: '',
  },
}));

vi.mock('@app/environment/environment.utils.api', () => ({
  IS_DEVELOPMENT_ENV: () => false,
}));

import { computeNativeChallenge } from './native-oauth-pkce';
import {
  EXCHANGE_CODE_PREFIX,
  mintExchangeCode,
  redeemExchangeCode,
} from './auth-token-bridge';

// RFC 7636 appendix B test vector.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const TOKEN = 'session-token-value';
const CODE = 'abc123';

type Row = {
  value: string;
  identifier: string;
  expiresAt: Date;
};

const future = (): Date => new Date(Date.now() + 60_000);
const past = (): Date => new Date(Date.now() - 60_000);

// Fresh literals passed straight into redeem are excess-checked against the
// production store. This keeps the old find/delete pair on the double so a
// revert to that pair fails the race test instead of throwing.
const storeOf = <T>(store: T): T => store;

/**
 * Both finds return the same row before either delete runs, and delete is void.
 * That is the installed Prisma adapter: delete-by-identifier is deleteMany and
 * the count is discarded, so two waiters both already hold the token.
 */
const openRace = (row: Row) => {
  let waiting = 2;
  let open: () => void = () => undefined;
  const opened = new Promise<void>(resolve => {
    open = resolve;
  });
  let consumed = false;
  return {
    createVerificationValue: async (data: Row) => data,
    findVerificationValue: async (_identifier: string) => {
      waiting -= 1;
      if (waiting === 0) {
        open();
      }
      await opened;
      return row;
    },
    deleteVerificationByIdentifier: async (_identifier: string) => undefined,
    consumeVerificationValue: async (_identifier: string) => {
      if (consumed) {
        return null;
      }
      consumed = true;
      return row.expiresAt < new Date() ? null : row;
    },
  };
};

const consistent = (row: Row | null) => {
  let current = row;
  const read = async () => current;
  return {
    createVerificationValue: async (data: Row) => data,
    findVerificationValue: read,
    deleteVerificationByIdentifier: async () => {
      current = null;
    },
    consumeVerificationValue: async () => {
      const found = current;
      current = null;
      if (!found || found.expiresAt < new Date()) {
        return null;
      }
      return found;
    },
  };
};

describe('redeemExchangeCode', () => {
  it('gives the token to one concurrent caller and null to the other', async () => {
    const store = openRace({
      value: TOKEN,
      identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
      expiresAt: future(),
    });
    const results = await Promise.all([
      redeemExchangeCode(store, CODE),
      redeemExchangeCode(store, CODE),
    ]);
    expect(results.filter(result => result === TOKEN)).toHaveLength(1);
    expect(results.filter(result => result === null)).toHaveLength(1);
  });

  it('returns the token once, then null', async () => {
    const store = consistent({
      value: TOKEN,
      identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
      expiresAt: future(),
    });
    expect(await redeemExchangeCode(store, CODE)).toBe(TOKEN);
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
  });

  it('returns null when the row is missing', async () => {
    const store = consistent(null);
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
  });

  it('returns null for an expired row and still consumes it', async () => {
    let burned = false;
    const store = storeOf({
      createVerificationValue: async (data: Row) => data,
      findVerificationValue: async () => ({
        value: TOKEN,
        identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
        expiresAt: past(),
      }),
      deleteVerificationByIdentifier: async () => {
        burned = true;
      },
      consumeVerificationValue: async () => {
        burned = true;
        return null;
      },
    });
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
    expect(burned).toBe(true);
  });

  it('returns null when consume hands back an already-expired row', async () => {
    const store = storeOf({
      createVerificationValue: async (data: Row) => data,
      findVerificationValue: async () => null,
      deleteVerificationByIdentifier: async () => undefined,
      consumeVerificationValue: async () => ({
        value: TOKEN,
        identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
        expiresAt: past(),
      }),
    });
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
  });

  it('returns null for an empty or non-string value', async () => {
    const empty = consistent({
      value: '',
      identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
      expiresAt: future(),
    });
    expect(await redeemExchangeCode(empty, CODE)).toBeNull();

    const weird = storeOf({
      createVerificationValue: async (data: Row) => data,
      findVerificationValue: async () => null,
      deleteVerificationByIdentifier: async () => undefined,
      consumeVerificationValue: async () =>
        ({
          value: 12,
          identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
          expiresAt: future(),
        }) as unknown as Row,
    });
    expect(await redeemExchangeCode(weird, CODE)).toBeNull();
  });

  it('returns null when the adapter throws', async () => {
    const store = storeOf({
      createVerificationValue: async (data: Row) => data,
      findVerificationValue: async () => {
        throw new Error('adapter down');
      },
      deleteVerificationByIdentifier: async () => {
        throw new Error('adapter down');
      },
      consumeVerificationValue: async () => {
        throw new Error('adapter down');
      },
    });
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
  });

  it('returns null for an empty or non-string code without touching the store', async () => {
    const store = storeOf({
      createVerificationValue: async (data: Row) => data,
      findVerificationValue: async () => {
        throw new Error('should not be called');
      },
      deleteVerificationByIdentifier: async () => {
        throw new Error('should not be called');
      },
      consumeVerificationValue: async () => {
        throw new Error('should not be called');
      },
    });
    expect(await redeemExchangeCode(store, '')).toBeNull();
    expect(
      await redeemExchangeCode(store, undefined as unknown as string)
    ).toBeNull();
  });
});

const boundValue = (challenge: string): string =>
  JSON.stringify({ token: TOKEN, challenge });

const rowWith = (value: string): Row => ({
  value,
  identifier: `${EXCHANGE_CODE_PREFIX}${CODE}`,
  expiresAt: future(),
});

describe('redeemExchangeCode with a PKCE challenge', () => {
  it('returns the token for the matching verifier', async () => {
    const store = consistent(rowWith(boundValue(CHALLENGE)));
    expect(await redeemExchangeCode(store, CODE, VERIFIER)).toBe(TOKEN);
  });

  it('returns null for a wrong verifier and burns the code', async () => {
    const store = consistent(rowWith(boundValue(CHALLENGE)));
    const wrong = computeNativeChallenge('another-verifier');
    expect(await redeemExchangeCode(store, CODE, wrong)).toBeNull();
    // The right verifier no longer helps: the intercepted-code attempt consumed it.
    expect(await redeemExchangeCode(store, CODE, VERIFIER)).toBeNull();
  });

  it('returns null when no verifier is sent, and burns the code', async () => {
    const store = consistent(rowWith(boundValue(CHALLENGE)));
    expect(await redeemExchangeCode(store, CODE)).toBeNull();
    expect(await redeemExchangeCode(store, CODE, VERIFIER)).toBeNull();
  });

  it('returns null for a malformed stored challenge (fail closed)', async () => {
    const store = consistent(rowWith(boundValue('')));
    expect(await redeemExchangeCode(store, CODE, VERIFIER)).toBeNull();
  });

  it('returns null for a JSON value without a token or with a bad shape', async () => {
    for (const value of [
      JSON.stringify({ challenge: CHALLENGE }),
      JSON.stringify({ token: 7, challenge: CHALLENGE }),
      JSON.stringify({ token: TOKEN, challenge: 7 }),
      '{not json',
      '{}',
    ]) {
      const store = consistent(rowWith(value));
      expect(await redeemExchangeCode(store, CODE, VERIFIER)).toBeNull();
    }
  });

  it('gives the token to one of two concurrent callers with the right verifier', async () => {
    const store = openRace(rowWith(boundValue(CHALLENGE)));
    const results = await Promise.all([
      redeemExchangeCode(store, CODE, VERIFIER),
      redeemExchangeCode(store, CODE, VERIFIER),
    ]);
    expect(results.filter(result => result === TOKEN)).toHaveLength(1);
  });
});

describe('redeemExchangeCode without a stored challenge', () => {
  it('a plain-string row (web OAuth, magic link, previous release) ignores any verifier', async () => {
    expect(
      await redeemExchangeCode(consistent(rowWith(TOKEN)), CODE, VERIFIER)
    ).toBe(TOKEN);
    expect(await redeemExchangeCode(consistent(rowWith(TOKEN)), CODE)).toBe(
      TOKEN
    );
  });

  it('a JSON row with token only behaves like a plain token', async () => {
    const store = consistent(rowWith(JSON.stringify({ token: TOKEN })));
    expect(await redeemExchangeCode(store, CODE)).toBe(TOKEN);
  });
});

describe('mintExchangeCode with a challenge', () => {
  const mintWith = async (challenge?: string) => {
    const saved: { row: Row | null } = { row: null };
    const code = await mintExchangeCode(
      {
        createVerificationValue: async data => {
          saved.row = data;
          return data;
        },
        consumeVerificationValue: async () => null,
      },
      TOKEN,
      challenge
    );
    return { code, row: saved.row };
  };

  it('stores a JSON {token, challenge} value when a challenge is given', async () => {
    const { row } = await mintWith(CHALLENGE);
    expect(JSON.parse(row?.value ?? '')).toEqual({
      token: TOKEN,
      challenge: CHALLENGE,
    });
  });

  it('keeps the plain token as the value without a challenge', async () => {
    expect((await mintWith()).row?.value).toBe(TOKEN);
    expect((await mintWith(undefined)).row?.value).toBe(TOKEN);
  });

  it('round-trips with redeem', async () => {
    const { code, row } = await mintWith(CHALLENGE);
    const store = consistent(row);
    expect(code).toMatch(/^[0-9a-f]{64}$/);
    expect(await redeemExchangeCode(store, code, VERIFIER)).toBe(TOKEN);
  });
});

describe('mintExchangeCode', () => {
  it('stores a 256-bit code under the xchg prefix for 60 seconds', async () => {
    const saved: { row: Row | null } = { row: null };
    const code = await mintExchangeCode(
      {
        createVerificationValue: async data => {
          saved.row = data;
          return data;
        },
        consumeVerificationValue: async () => null,
      },
      TOKEN
    );
    const row = saved.row;
    if (row === null) {
      throw new Error('mint did not store a row');
    }
    expect(code).toMatch(/^[0-9a-f]{64}$/);
    expect(row.identifier).toBe(`${EXCHANGE_CODE_PREFIX}${code}`);
    expect(row.value).toBe(TOKEN);
    const ttl = row.expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(55_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});
