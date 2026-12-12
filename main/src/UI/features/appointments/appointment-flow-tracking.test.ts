import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { trackFlowStep } from '../../../application/analytics/flow-events';
import {
  trackAppointmentCreated,
  trackAppointmentStatus,
  trackAppointmentTimeChanged,
} from './appointment-flow-tracking';

vi.mock('../../../application/analytics/flow-events', () => ({
  trackFlowStep: vi.fn(),
}));

const visit = (over: Partial<AppointmentDto> = {}): AppointmentDto => ({
  id: 'secret-id',
  stylist_account_id: 'acc',
  client_user_id: 'user',
  my_side: 'STYLIST',
  counterpart: { id: 'user', display_name: 'Anna Nowak', avatar_url: null },
  is_guest: false,
  guest_name: null,
  starts_at: '2026-12-09T09:00:00.000Z',
  duration_minutes: 60,
  note: 'Private note',
  session_id: null,
  status: 'CONFIRMED',
  proposed_by: 'STYLIST',
  cancelled_by: null,
  revision: 1,
  awaiting_me: false,
  pair_active: true,
  created_at: '2026-12-07T09:00:00.000Z',
  updated_at: '2026-12-07T09:00:00.000Z',
  ...over,
});

describe('booking flow steps', () => {
  beforeEach(() => vi.mocked(trackFlowStep).mockClear());

  it('a stylist planning a visit says guest or paired, a client sends a request', () => {
    trackAppointmentCreated(visit({ is_guest: true, client_user_id: null }));
    trackAppointmentCreated(visit({ session_id: 'sess' }));
    trackAppointmentCreated(visit({ my_side: 'CLIENT', status: 'PENDING' }));
    expect(vi.mocked(trackFlowStep).mock.calls).toEqual([
      [
        'appointment',
        'planned',
        { kind: 'guest', linked_session: false, measurement_version: 1 },
      ],
      [
        'appointment',
        'planned',
        { kind: 'paired', linked_session: true, measurement_version: 1 },
      ],
      [
        'appointment',
        'request_sent',
        { linked_session: false, measurement_version: 1 },
      ],
    ]);
  });

  it.each([
    ['CONFIRM', 'STYLIST', 'request_confirmed'],
    ['DECLINE', 'STYLIST', 'request_declined'],
    ['CANCEL', 'STYLIST', 'cancelled'],
    ['CANCEL', 'CLIENT', 'request_withdrawn'],
  ] as const)('%s by %s fires %s', (action, side, step) => {
    trackAppointmentStatus(action, visit({ my_side: side }));
    expect(trackFlowStep).toHaveBeenCalledExactlyOnceWith('appointment', step, {
      role: side === 'STYLIST' ? 'stylist' : 'client',
      measurement_version: 1,
    });
  });

  it('a new time fires time_changed', () => {
    trackAppointmentTimeChanged(visit());
    expect(trackFlowStep).toHaveBeenCalledExactlyOnceWith(
      'appointment',
      'time_changed',
      { role: 'stylist', measurement_version: 1 }
    );
  });

  it('never sends a name, id, note or time', () => {
    trackAppointmentCreated(visit({ session_id: 'sess' }));
    trackAppointmentStatus('CANCEL', visit());
    trackAppointmentTimeChanged(visit());
    const sent = JSON.stringify(vi.mocked(trackFlowStep).mock.calls);
    for (const secret of ['Anna', 'secret-id', 'Private', '2026-12', 'user']) {
      expect(sent).not.toContain(secret);
    }
  });
});
