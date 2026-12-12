import { describe, expect, it } from 'vitest';
import { pairKey } from './appointment.helper';
import { mapAppointmentToDto } from './appointment.mapper';
import {
  CLIENT_ID,
  makeGuestRow,
  makeRow,
  NOW,
  STYLIST_ACCOUNT_ID,
} from '../../test-utils/appointment.fixture';

const ACTIVE = new Set([pairKey(STYLIST_ACCOUNT_ID, CLIENT_ID)]);
const ctx = { activePairs: ACTIVE, now: NOW };

/** The client profile of a paired row (the fixture always has one). */
const clientOf = (row: ReturnType<typeof makeRow>) => {
  if (row.client_user === null) {
    throw new Error('fixture row has no client');
  }
  return row.client_user;
};

describe('mapAppointmentToDto', () => {
  it('shows the stylist her client by name and never carries an e-mail address', () => {
    const dto = mapAppointmentToDto(makeRow(), 'STYLIST', ctx);
    expect(dto.counterpart).toEqual({
      id: CLIENT_ID,
      display_name: 'Ala Kowalska',
      avatar_url: null,
    });
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('email');
  });

  it('shows the client her stylist by the stylist account id and display name', () => {
    const dto = mapAppointmentToDto(makeRow(), 'CLIENT', ctx);
    expect(dto.counterpart).toEqual({
      id: STYLIST_ACCOUNT_ID,
      display_name: 'Studio Ewy',
      avatar_url: null,
    });
    expect(dto.my_side).toBe('CLIENT');
  });

  it('falls back to the business name, then to an empty name', () => {
    const base = makeRow();
    const business = makeRow({
      stylist_account: {
        ...base.stylist_account,
        display_name: ' ',
        business_name: 'Nails by E',
      },
    });
    expect(
      mapAppointmentToDto(business, 'CLIENT', ctx).counterpart?.display_name
    ).toBe('Nails by E');
    const nameless = makeRow({
      client_user: { ...clientOf(base), name: '' },
    });
    expect(
      mapAppointmentToDto(nameless, 'STYLIST', ctx).counterpart?.display_name
    ).toBe('');
  });

  it('prefers the custom photo over the provider image', () => {
    const base = makeRow();
    const row = makeRow({
      client_user: {
        ...clientOf(base),
        avatar_url: 'https://cdn/own.jpg',
        image: 'https://cdn/google.jpg',
      },
    });
    expect(
      mapAppointmentToDto(row, 'STYLIST', ctx).counterpart?.avatar_url
    ).toBe('https://cdn/own.jpg');
  });

  it('masks an inactive client and an inactive stylist (no name, no photo)', () => {
    const base = makeRow();
    const goneClient = makeRow({
      client_user: {
        ...clientOf(base),
        is_active: false,
        avatar_url: 'https://cdn/a.jpg',
      },
    });
    expect(mapAppointmentToDto(goneClient, 'STYLIST', ctx).counterpart).toEqual(
      {
        id: CLIENT_ID,
        display_name: '',
        avatar_url: null,
      }
    );
    const goneStylist = makeRow({
      stylist_account: {
        ...base.stylist_account,
        created_by_user: {
          image: 'https://cdn/g.jpg',
          avatar_url: null,
          is_active: false,
        },
      },
    });
    expect(mapAppointmentToDto(goneStylist, 'CLIENT', ctx).counterpart).toEqual(
      {
        id: STYLIST_ACCOUNT_ID,
        display_name: '',
        avatar_url: null,
      }
    );
  });

  it('awaiting_me: a PENDING future request proposed by the other side', () => {
    expect(mapAppointmentToDto(makeRow(), 'STYLIST', ctx).awaiting_me).toBe(
      true
    );
    expect(mapAppointmentToDto(makeRow(), 'CLIENT', ctx).awaiting_me).toBe(
      false
    );
    expect(
      mapAppointmentToDto(makeRow({ status: 'CONFIRMED' }), 'STYLIST', ctx)
        .awaiting_me
    ).toBe(false);
    expect(
      mapAppointmentToDto(
        makeRow({ starts_at: new Date(NOW.getTime() - 1000) }),
        'STYLIST',
        ctx
      ).awaiting_me
    ).toBe(false);
  });

  it('pair_active follows the active pair set', () => {
    expect(mapAppointmentToDto(makeRow(), 'STYLIST', ctx).pair_active).toBe(
      true
    );
    expect(
      mapAppointmentToDto(makeRow(), 'STYLIST', {
        activePairs: new Set(),
        now: NOW,
      }).pair_active
    ).toBe(false);
  });

  it('a guest appointment has no counterpart, is_guest and is never pair_active', () => {
    const dto = mapAppointmentToDto(makeGuestRow(), 'STYLIST', ctx);
    expect(dto).toMatchObject({
      counterpart: null,
      is_guest: true,
      guest_name: 'Pani z Instagrama',
      client_user_id: null,
      pair_active: false,
      awaiting_me: false,
    });
  });

  it('serializes timestamps as ISO strings', () => {
    const dto = mapAppointmentToDto(makeRow(), 'STYLIST', ctx);
    expect(dto.starts_at).toBe(makeRow().starts_at.toISOString());
    expect(typeof dto.created_at).toBe('string');
  });
});
