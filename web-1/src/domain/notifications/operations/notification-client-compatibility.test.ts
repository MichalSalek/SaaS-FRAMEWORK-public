import { parseAnnouncementLinks } from '@kernel/domain/admin/announcement-links';
import { describe, expect, it } from 'vitest';
import type { NotificationDTO } from '@kernel/models/notifications/notifications.dto';
import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import { notificationRowSchema } from '@kernel/domain/notifications/notifications.contract-schemas';
import { notificationForClient } from './notification-client-compatibility';

const reminder: NotificationDTO = {
  id: 'reminder/id',
  type: 'SESSION_EXPIRING_SOON',
  actor_name: 'Anna',
  target_path: '/app/sessions/session-1',
  recipient_role: 'CLIENT',
  created_at: '2026-11-08T20:00:00.000Z',
  read_at: null,
};

describe('notification wire compatibility', () => {
  it('keeps the new type only for an explicitly capable client', () => {
    expect(notificationForClient(reminder, '2')).toBe(reminder);
    expect(notificationForClient(reminder, '3')).toBe(reminder);
    expect(notificationForClient(reminder).type).toBe('SYSTEM_ANNOUNCEMENT');
  });
  it('serves every appointment type as an announcement to schema 2 and to no schema, natively to schema 3', () => {
    const types = [
      'APPOINTMENT_REQUESTED',
      'APPOINTMENT_CONFIRMED',
      'APPOINTMENT_DECLINED',
      'APPOINTMENT_RESCHEDULED',
      'APPOINTMENT_CANCELLED',
      'APPOINTMENT_REMINDER',
    ] as const;
    for (const type of types) {
      const row: NotificationDTO = {
        ...reminder,
        type,
        target_path: '/app/appointments',
      };
      for (const schema of ['2', undefined, '1']) {
        const wire = notificationForClient(row, schema);
        expect(wire.type).toBe('SYSTEM_ANNOUNCEMENT');
        expect(wire.target_path).toBe('/app/appointments');
        expect(wire.id).toBe(row.id);
        expect(notificationRowSchema.safeParse(wire).success).toBe(true);
      }
      expect(notificationForClient(row, '3')).toBe(row);
    }
  });
  it('a schema 2 client still gets SESSION_EXPIRING_SOON natively', () => {
    const wire = notificationForClient(reminder, '2');
    expect(wire.type).toBe('SESSION_EXPIRING_SOON');
  });
  it('preserves role, target and read-marker identity while giving old tabs translated copy', () => {
    const wire = notificationForClient(reminder);
    expect(wire).toMatchObject({ ...reminder, type: 'SYSTEM_ANNOUNCEMENT' });
    expect(wire.announcement?.primary_href).toBeNull();
    for (const locale of ['pl', 'en', 'de'] as const) {
      expect(wire.announcement?.translations[locale]?.title).toBeTruthy();
      const message = wire.announcement?.translations[locale]?.message ?? '';
      expect(
        parseAnnouncementLinks(message).some(
          part =>
            part.href === `${ROUTES_FRONT.NOTIFICATION_OPEN}?id=reminder%2Fid`
        )
      ).toBe(true);
    }
    expect(notificationRowSchema.safeParse(wire).success).toBe(true);
  });
  it('does not alter existing announcements or other notification types', () => {
    const existing: NotificationDTO = { ...reminder, type: 'MESSAGE_RECEIVED' };
    expect(notificationForClient(existing)).toBe(existing);
  });
});
