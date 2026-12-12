import { describe, expect, it, vi } from 'vitest';

const queryRawUnsafe = vi.hoisted(() => vi.fn());
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: { $queryRawUnsafe: queryRawUnsafe } },
}));

import {
  AUTH_READ_UNVERIFIED_FIELDS,
  AUTH_USER_SQL,
  readAuthUser_IO,
} from './user-auth-read.query';

describe('auth user read: one statement, generated from the model', () => {
  it('covers only column types verified against the model read', () => {
    // A new Decimal, BigInt or Bytes column lands here: extend VERIFIED_SCALAR_TYPES only with
    // a passing parity run of tests/postgres/auth-hot-path.test.ts.
    expect(AUTH_READ_UNVERIFIED_FIELDS).toEqual([]);
  });

  it('selects mapped columns under their model names and binds the id', async () => {
    expect(AUTH_USER_SQL).toContain('u."email_verified" AS "u__emailVerified"');
    expect(AUTH_USER_SQL).toContain('FROM "users" u');
    expect(AUTH_USER_SQL).toContain('sa."pricing_plan" AS "sa__pricing_plan"');
    expect(AUTH_USER_SQL).toContain(
      'ca."client_account_id" AS "ca__client_account_id"'
    );
    expect(AUTH_USER_SQL).toContain('WHERE u."id" = $1');
    expect(AUTH_USER_SQL).toContain('sa."account_id" AS "sa__account_id"');
    queryRawUnsafe.mockResolvedValueOnce([]);
    await expect(readAuthUser_IO("x' OR 1=1")).resolves.toBeNull();
    expect(queryRawUnsafe).toHaveBeenCalledWith(AUTH_USER_SQL, "x' OR 1=1");
  });

  it('builds null account sides from an unmatched join and nests a matched one', async () => {
    queryRawUnsafe.mockResolvedValueOnce([
      {
        u__id: 'u1',
        u__email: 'a@b.test',
        sa__account_id: null,
        sa__pricing_plan: null,
        ca__client_account_id: 'ca1',
        ca__created_by_user_id: 'u1',
      },
    ]);
    const user = await readAuthUser_IO('u1');
    expect(user?.id).toBe('u1');
    expect(user?.stylist_account).toBeNull();
    expect(user?.client_account?.client_account_id).toBe('ca1');
    expect(Object.keys(user ?? {}).some(key => key.includes('__'))).toBe(false);
  });
});
