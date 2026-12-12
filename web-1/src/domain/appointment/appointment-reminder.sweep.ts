import { TIME } from '@kernel/application/constants.config';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import { AppointmentStatusValue } from '@kernel/models/db_models.generated.dto';
import { DB_CLIENT } from '@app/db/db.client';
import { withWriteTx } from '@app/db/with-write-tx';
import { reportIssueBackend } from '@app/debugger/error-handler';
import { APPOINTMENT_SELECT, type AppointmentRow } from './appointment.helper';
import {
  writeAppointmentSignal,
  type AppointmentPostCommitEffect,
} from './appointment-notify.helper';

const REMINDER_BATCH = 500;

/**
 * One reminder per confirmed visit, both sides hear (bell + push), the client also by e-mail, once
 * the start is within REMINDER_HOURS_BEFORE.
 *
 * DECISION: the claim is ONE conditional UPDATE on (id, CONFIRMED, revision, reminder_sent_at null,
 * start still inside the window). Two sweeps, or a sweep racing a cancel / a new time, cannot both
 * remind: the loser matches 0 rows and writes nothing. The claim and the bell / e-mail intent are
 * one transaction, so a failed write rolls the claim back and the next sweep retries; push and the
 * outbox kick run after the commit; the UPDATE re-checks every shortlist condition. Guest visits are
 * never listed; an ended pair or a deactivated person makes `writeAppointmentSignal` emit nothing
 * while the claim stands. `reminderSentAtFor` sets `reminder_sent_at` at creation / confirmation
 * inside the window and a new time clears it. Test: appointment-reminder.sweep.test.ts.
 */
export const sendAppointmentReminders = async ({
  now = new Date(),
}: {
  now?: Date;
} = {}): Promise<number> => {
  const windowEnd = new Date(
    now.getTime() + APPOINTMENT_CONFIG.REMINDER_HOURS_BEFORE * TIME.MS_PER_HOUR
  );
  const candidates = await DB_CLIENT.use.appointment.findMany({
    where: {
      status: AppointmentStatusValue.CONFIRMED,
      client_user_id: { not: null },
      reminder_sent_at: null,
      starts_at: { gt: now, lte: windowEnd },
    },
    select: { id: true, revision: true },
    orderBy: { starts_at: 'asc' },
    take: REMINDER_BATCH,
  });

  let completed = 0;
  for (const candidate of candidates) {
    try {
      const effects = await withWriteTx(
        async (tx): Promise<AppointmentPostCommitEffect[] | null> => {
          const claimed = await tx.appointment.updateMany({
            where: {
              id: candidate.id,
              status: AppointmentStatusValue.CONFIRMED,
              revision: candidate.revision,
              reminder_sent_at: null,
              client_user_id: { not: null },
              starts_at: { gt: now, lte: windowEnd },
            },
            data: { reminder_sent_at: now },
          });
          if (claimed.count === 0) {
            return null;
          }
          const row: AppointmentRow | null = await tx.appointment.findUnique({
            where: { id: candidate.id },
            select: APPOINTMENT_SELECT,
          });
          if (!row) {
            return null;
          }
          const forClient = await writeAppointmentSignal(tx, row, {
            kind: 'REMINDER',
            recipient: 'CLIENT',
            now,
          });
          const forStylist = await writeAppointmentSignal(tx, row, {
            kind: 'REMINDER',
            recipient: 'STYLIST',
            now,
          });
          return [...forClient, ...forStylist];
        }
      );
      if (effects === null) {
        continue;
      }
      completed += 1;
      // Push and the mail kick are best-effort and never run while the transaction is open.
      const results = await Promise.allSettled(effects.map(effect => effect()));
      if (results.some(result => result.status === 'rejected')) {
        reportIssueBackend({
          namespace: 'APPOINTMENT_REMINDER_EFFECT',
          message: 'An appointment reminder push or mail kick failed',
          payload: { appointmentId: candidate.id },
          mode: 'error',
        });
      }
    } catch (error) {
      reportIssueBackend({
        namespace: 'APPOINTMENT_REMINDER',
        message:
          'Failed to store an appointment reminder; the next sweep retries',
        payload: {
          appointmentId: candidate.id,
          error: error instanceof Error ? error.message : String(error),
        },
        mode: 'error',
      });
    }
  }

  if (completed > 0) {
    reportIssueBackend({
      namespace: 'APPOINTMENT_REMINDER',
      message: `Sent ${completed} appointment reminders`,
      payload: { count: completed },
      mode: 'info',
    });
  }
  return completed;
};
