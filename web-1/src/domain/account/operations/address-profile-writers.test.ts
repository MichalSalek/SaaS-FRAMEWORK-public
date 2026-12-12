import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import { accountUpdateStylistProfile_IO } from './account-stylist-profile.operations';
import { updateSalonProfile_IO } from '@domain/salon-profile/salon-profile.operations';
import { geocodeAddress } from '@app/maps/geocoding.utils';

vi.mock('@app/maps/geocoding.utils', () => ({ geocodeAddress: vi.fn() }));
vi.mock('@app/event-log/event-log.client', () => ({
  writeRawEventLog_IO: vi.fn(async () => undefined),
}));

const fixture = () => {
  const row = {
    account_id: 'owner',
    created_by_user_id: 'user',
    pricing_plan: 'STUDIO',
    payment_status: 'PAID',
    account_status: 'ACTIVE',
    subscription_status: 'ACTIVE',
    account_expiration_date: null,
    salon_profile_name: 'Salon',
    salon_show_team: true,
    salon_brand_accent_color: null,
    display_name: 'Anna',
    business_name: null,
    avatar_url:
      'https://res.cloudinary.com/example-cloud/image/upload/v1/legacy/avatar.jpg',
    vanity_url: null,
    created_by_user: { image: null },
    address_city: 'Kraków',
    address_country: 'PL',
    address_street: null,
    address_postal_code: null,
    latitude: 50 as number | null,
    longitude: 19 as number | null,
    phone: null,
    website: null,
    instagram_handle: null,
  };
  const write = vi.fn(async ({ data }: { data: Partial<typeof row> }) => {
    Object.assign(row, data);
    return { ...row };
  });
  mockDb({
    stylistAccount: {
      findUnique: async () => ({ ...row }),
      findFirst: async () => ({ ...row }),
      findMany: async () => [],
      update: write,
    },
    galleryRecord: { count: async () => 0, findMany: async () => [] },
    salonShowcaseWork: { deleteMany: async () => ({ count: 0 }) },
  });
  return { row, write };
};
const save = (
  kind: 'stylist' | 'salon',
  address: { address_city?: string; address_country?: 'PL'; phone?: string }
) =>
  kind === 'stylist'
    ? accountUpdateStylistProfile_IO({
        account_id: 'owner',
        created_by_user_id: 'user',
        stylist_pricing_plan: 'STUDIO',
        body: { location: address },
      })
    : updateSalonProfile_IO({ accountId: 'owner', body: { contact: address } });

beforeEach(() => vi.mocked(geocodeAddress).mockReset());
describe.each(['stylist', 'salon'] as const)('%s address writer', kind => {
  it('clears an obsolete point after a city change with no match, then retries the same complete address', async () => {
    const { row } = fixture();
    vi.mocked(geocodeAddress)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        latitude: 52,
        longitude: 21,
        display_name: 'test',
      });
    expect(
      (await save(kind, { address_city: 'Warszawa', address_country: 'PL' }))
        .success
    ).toBe(true);
    expect(row).toMatchObject({
      address_city: 'Warszawa',
      latitude: null,
      longitude: null,
    });
    expect(
      (await save(kind, { address_city: 'Warszawa', address_country: 'PL' }))
        .success
    ).toBe(true);
    expect(row).toMatchObject({
      address_city: 'Warszawa',
      latitude: 52,
      longitude: 21,
    });
    expect(geocodeAddress).toHaveBeenCalledTimes(2);
  });
  it('saves a phone without geocoding or changing the legacy avatar', async () => {
    const { row } = fixture();
    const avatar = row.avatar_url;
    expect((await save(kind, { phone: '+48123456789' })).success).toBe(true);
    expect(geocodeAddress).not.toHaveBeenCalled();
    expect(row.avatar_url).toBe(avatar);
  });
  it('rejects a delayed address result after a newer city is saved', async () => {
    const { row, write } = fixture();
    let finish!: (value: {
      latitude: number;
      longitude: number;
      display_name: string;
    }) => void;
    vi.mocked(geocodeAddress).mockReturnValue(
      new Promise(resolve => {
        finish = resolve;
      })
    );
    const pending = save(kind, {
      address_city: 'Warszawa',
      address_country: 'PL',
    });
    await vi.waitFor(() => expect(geocodeAddress).toHaveBeenCalled());
    Object.assign(row, { address_city: 'Gdańsk', latitude: 54, longitude: 18 });
    finish({ latitude: 52, longitude: 21, display_name: 'test' });
    expect(await pending).toMatchObject({
      success: false,
      error: { type: 'SERIALIZATION_CONFLICT' },
    });
    expect(write).not.toHaveBeenCalled();
    expect(row).toMatchObject({
      address_city: 'Gdańsk',
      latitude: 54,
      longitude: 18,
    });
  });
});
