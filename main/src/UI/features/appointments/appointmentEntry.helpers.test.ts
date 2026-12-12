import { describe, expect, it } from 'vitest';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { buildAppointmentEntryHref } from './appointmentEntry.helpers';

describe('buildAppointmentEntryHref', () => {
  it('always opens the sheet', () => {
    expect(buildAppointmentEntryHref({})).toBe(
      `${ROUTES_FRONT.APPOINTMENTS}?new=1`
    );
  });

  it('carries the pair and the session when given', () => {
    expect(
      buildAppointmentEntryHref({ pairId: 'pair-1', sessionId: 'sess-2' })
    ).toBe(`${ROUTES_FRONT.APPOINTMENTS}?new=1&pair=pair-1&session=sess-2`);
  });

  it('skips empty and missing values', () => {
    expect(buildAppointmentEntryHref({ pairId: '', sessionId: null })).toBe(
      `${ROUTES_FRONT.APPOINTMENTS}?new=1`
    );
  });
});
