import { describe, expect, it } from 'vitest';
import {
  buildCreatePayload,
  buildProposePayload,
  getComposerProblem,
  matchesSearch,
  nearestDuration,
  type ComposerValues,
} from './appointmentComposer.logic';

const NOW = new Date('2026-12-07T09:00:00.000Z');

const stylist = (over: Partial<ComposerValues> = {}): ComposerValues => ({
  side: 'STYLIST',
  dayKey: '2026-12-09',
  minutes: 10 * 60 + 5,
  durationMinutes: 90,
  note: '',
  client: { kind: 'guest' },
  guestName: '',
  stylistCounterpartId: null,
  sessionId: null,
  ...over,
});

const client = (over: Partial<ComposerValues> = {}): ComposerValues => ({
  ...stylist(),
  side: 'CLIENT',
  stylistCounterpartId: 'acc-1',
  ...over,
});

describe('buildCreatePayload', () => {
  it('sends a guest visit without counterpart, with the chosen length', () => {
    expect(buildCreatePayload(stylist())).toEqual({
      starts_at: '2026-12-09T09:05:00.000Z',
      duration_minutes: 90,
    });
  });

  it('adds a trimmed guest name and note only when they hold text', () => {
    expect(
      buildCreatePayload(
        stylist({ guestName: '  Ewa  ', note: ' paznokcie ślubne ' })
      )
    ).toEqual({
      starts_at: '2026-12-09T09:05:00.000Z',
      duration_minutes: 90,
      guest_name: 'Ewa',
      note: 'paznokcie ślubne',
    });
    expect(
      buildCreatePayload(stylist({ guestName: '   ', note: '  ' }))
    ).not.toHaveProperty('guest_name');
  });

  it('sends a connected client as counterpart and drops any typed guest name', () => {
    const payload = buildCreatePayload(
      stylist({
        client: { kind: 'client', counterpartId: 'user-7' },
        guestName: 'Ewa',
      })
    );
    expect(payload).toMatchObject({
      counterpart_id: 'user-7',
      duration_minutes: 90,
    });
    expect(payload).not.toHaveProperty('guest_name');
  });

  it("sends a client's request to her stylist, with the session and no duration", () => {
    const payload = buildCreatePayload(
      client({ sessionId: 'sess-1', note: 'Na sobotę' })
    );
    expect(payload).toEqual({
      starts_at: '2026-12-09T09:05:00.000Z',
      counterpart_id: 'acc-1',
      session_id: 'sess-1',
      note: 'Na sobotę',
    });
    expect(payload).not.toHaveProperty('duration_minutes');
  });

  it('refuses a client request without a stylist and an unreal day', () => {
    expect(
      buildCreatePayload(client({ stylistCounterpartId: null }))
    ).toBeNull();
    expect(buildCreatePayload(stylist({ dayKey: '2026-02-31' }))).toBeNull();
  });
});

describe('getComposerProblem', () => {
  it('accepts a normal future time', () => {
    expect(getComposerProblem(stylist(), NOW)).toBeNull();
  });

  it('flags the past, the far future and an unreal time', () => {
    expect(getComposerProblem(stylist({ dayKey: '2026-12-06' }), NOW)).toBe(
      'IN_PAST'
    );
    expect(getComposerProblem(stylist({ dayKey: '2028-01-01' }), NOW)).toBe(
      'TOO_FAR'
    );
    expect(getComposerProblem(stylist({ dayKey: '' }), NOW)).toBe(
      'INVALID_TIME'
    );
  });

  it('needs a stylist for a client and caps the note', () => {
    expect(
      getComposerProblem(client({ stylistCounterpartId: null }), NOW)
    ).toBe('NO_COUNTERPART');
    expect(getComposerProblem(stylist({ note: 'a'.repeat(301) }), NOW)).toBe(
      'NOTE_TOO_LONG'
    );
    expect(
      getComposerProblem(stylist({ note: 'a'.repeat(300) }), NOW)
    ).toBeNull();
  });
});

describe('buildProposePayload', () => {
  it('carries the revision the screen saw and the new instant', () => {
    expect(
      buildProposePayload({
        appointmentId: 'a1',
        revision: 3,
        dayKey: '2026-12-10',
        minutes: 14 * 60,
        durationMinutes: 60,
      })
    ).toEqual({
      appointment_id: 'a1',
      revision: 3,
      starts_at: '2026-12-10T13:00:00.000Z',
      duration_minutes: 60,
    });
  });
});

describe('helpers', () => {
  it('snaps a stray length to the nearest allowed one', () => {
    expect(nearestDuration(60)).toBe(60);
    expect(nearestDuration(null)).toBe(60);
    expect(nearestDuration(20)).toBe(30);
    expect(nearestDuration(1000)).toBe(240);
  });

  it('searches without caring for case or Polish letters', () => {
    expect(matchesSearch('Żaneta Łukasik', 'zan')).toBe(true);
    expect(matchesSearch('Żaneta Łukasik', 'LUKA')).toBe(true);
    expect(matchesSearch('Anna', 'ew')).toBe(false);
    expect(matchesSearch('Anna', '  ')).toBe(true);
  });
});
