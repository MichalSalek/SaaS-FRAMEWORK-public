import { ROUTES_FRONT } from '@kernel/domain/routing/routing.config';
import type {
  NotificationDTO,
  NotificationType,
} from '@kernel/models/notifications/notifications.dto';
import { renderNotificationCopy } from '@kernel/domain/notifications/notification-copy.config';

/**
 * The first wire schema that knows a notification type. A type missing here has existed since
 * schema 1. A new enum member gets the schema of the bundle that ships its icon; a client that
 * advertises a lower schema (or none) is served the type as a SYSTEM_ANNOUNCEMENT instead.
 */
export const NOTIFICATION_TYPE_SINCE_SCHEMA: Partial<
  Record<NotificationType, number>
> = {
  SESSION_EXPIRING_SOON: 2,
  APPOINTMENT_REQUESTED: 3,
  APPOINTMENT_CONFIRMED: 3,
  APPOINTMENT_DECLINED: 3,
  APPOINTMENT_RESCHEDULED: 3,
  APPOINTMENT_CANCELLED: 3,
  APPOINTMENT_REMINDER: 3,
};

/** `notification_schema` the client sent; absent or unknown = the oldest client (1). */
const clientSchemaNumber = (schema: string | undefined): number => {
  const parsed = Number.parseInt(schema ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
};

/** Old open tabs cannot render a newly introduced notification enum member.
 * Adapt the wire only; storage, deduplication, roles and read markers stay canonical. */
export function notificationForClient(
  notification: NotificationDTO,
  schema?: string
): NotificationDTO {
  const since = NOTIFICATION_TYPE_SINCE_SCHEMA[notification.type] ?? 1;
  if (since <= clientSchemaNumber(schema)) {
    return notification;
  }
  const href = `${ROUTES_FRONT.NOTIFICATION_OPEN}?id=${encodeURIComponent(notification.id)}`;
  const translation = (locale: 'pl' | 'en' | 'de') => {
    const copy = renderNotificationCopy(
      locale,
      notification.type,
      notification.actor_name
    );
    return { title: copy.title, message: `[${copy.body}](${href})` };
  };
  return {
    ...notification,
    type: 'SYSTEM_ANNOUNCEMENT',
    announcement: {
      translations: {
        pl: translation('pl'),
        en: translation('en'),
        de: translation('de'),
      },
      primary_href: null,
    },
  };
}
