/**
 * updateSalonProfile_IO rollback signals: a state change between the preflight and the locked
 * transaction rolls it back with a typed signal that maps to the same result as before.
 */
import { describe, it, expect, vi } from 'vitest';
import { mockDb } from '../../test-utils/mockApiHandler';
import { updateSalonProfile_IO } from './salon-profile.operations';
const owner = {
  account_id: 'owner',
  pricing_plan: 'STUDIO',
  subscription_status: 'ACTIVE',
  payment_status: 'PAID',
  account_status: 'ACTIVE',
  account_expiration_date: null,
  salon_profile_name: 'Salon',
  salon_brand_accent_color: null,
  salon_show_team: true,
  display_name: 'Anna',
  business_name: null,
  avatar_url: 'legacy-face',
  salon_logo_url: 'salon-logo',
  vanity_url: 'anna',
  created_by_user: { avatar_url: 'person-photo', image: 'oauth-photo' },
  address_city: 'Warszawa',
  website: null,
  instagram_handle: null,
  phone: null,
};
describe('salon profile rollback signals', () => {
  it('answers ACCOUNT_NOT_FOUND when the plan lapses between the preflight and the owner lock', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(owner)
      .mockResolvedValue({ ...owner, pricing_plan: 'FREE' });
    const write = vi.fn();
    mockDb({ stylistAccount: { findUnique: read, update: write } });
    const result = await updateSalonProfile_IO({
      accountId: 'owner',
      body: {
        name: 'Salon',
        brand_accent_color: null,
        show_team: true,
        pinned_record_ids: [],
      },
    });
    expect(result).toEqual({
      success: false,
      error: { type: 'ACCOUNT_NOT_FOUND', accountId: 'owner' },
    });
    expect(write).not.toHaveBeenCalled();
  });
  it('treats a salon link retired between the pre-check and the write as unavailable', async () => {
    const aliasRead = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ account_id: 'other' });
    const write = vi.fn();
    mockDb({
      stylistAccount: {
        findUnique: async () => owner,
        findFirst: async () => null,
        update: write,
      },
      profileLinkAlias: { findUnique: aliasRead },
    });
    const result = await updateSalonProfile_IO({
      accountId: 'owner',
      body: { salon_vanity_url: 'retired-link' },
    });
    expect(result).toEqual({
      success: false,
      error: {
        type: 'VALIDATION_ERROR',
        field: 'salon_vanity_url',
        message: 'Address unavailable',
      },
    });
    // Reached the in-transaction re-check (second alias read), and nothing was written.
    expect(aliasRead).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
  });
});
