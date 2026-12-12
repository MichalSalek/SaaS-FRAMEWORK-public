import { TIME } from '@kernel/application/constants.config';
import { defineScheduledJob } from '@app/scheduler/scheduled-job';
import { isBookingEnabled } from '@app/feature-flags/feature-flags.guard';
import { sendAppointmentReminders } from './appointment-reminder.sweep';

// DECISION: every 30 min (the external tick's period). The reminder window is 24 h and a visit
// confirmed inside it is marked at confirmation, so a late round costs at most half an hour of
// lead time. `wakesOnTick`: the tick wakes a sleeping database for it (inside the shared 09-21 UTC
// waking window), so the reminder does not wait for traffic. The body reports its own count and
// failures; a per-row failure is retried by the next round. While BOOKING_ENABLED is off the round
// does nothing (the handlers answer 404 then, so no reminder may leak out); visits still inside the
// window are reminded after the flag is switched on again.
export const appointmentReminderJob = defineScheduledJob({
  name: 'appointment-reminder',
  wakesOnTick: true,
  intervalMs: 30 * TIME.MS_PER_MINUTE,
  run: async () => {
    if (!(await isBookingEnabled())) {
      return;
    }
    await sendAppointmentReminders();
  },
});
