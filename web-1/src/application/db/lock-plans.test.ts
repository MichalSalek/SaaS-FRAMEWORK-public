import { describe, expect, it } from 'vitest';
import { sessionActivityUsersLockPlan } from './lock-plans';

describe('sessionActivityUsersLockPlan', () => {
  it('locks the client FOR UPDATE and the stylist owner only in KEY SHARE', () => {
    expect(sessionActivityUsersLockPlan('client', 'owner')).toEqual([
      { table: 'User', id: 'client', mode: 'FOR UPDATE' },
      { table: 'User', id: 'owner', mode: 'FOR KEY SHARE' },
    ]);
  });

  it('locks only the client when the session has no stylist', () => {
    expect(sessionActivityUsersLockPlan('client', null)).toEqual([
      { table: 'User', id: 'client', mode: 'FOR UPDATE' },
    ]);
  });
});
