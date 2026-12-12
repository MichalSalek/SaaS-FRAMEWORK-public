import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ enabled: vi.fn(), sweep: vi.fn() }));
vi.mock('@app/feature-flags/feature-flags.guard', () => ({
  isBookingEnabled: mocks.enabled,
}));
vi.mock('./appointment-reminder.sweep', () => ({
  sendAppointmentReminders: mocks.sweep,
}));
import { appointmentReminderJob } from './appointment-reminder.job';

const context = { signal: new AbortController().signal };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sweep.mockResolvedValue(0);
});

describe('appointmentReminderJob', () => {
  it('runs the sweep while BOOKING_ENABLED is on', async () => {
    mocks.enabled.mockResolvedValue(true);
    await appointmentReminderJob.run(context);
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
  });

  it('does no work while BOOKING_ENABLED is off', async () => {
    mocks.enabled.mockResolvedValue(false);
    await appointmentReminderJob.run(context);
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it('fails closed: a flag read that throws never starts the sweep', async () => {
    mocks.enabled.mockRejectedValue(new Error('flags unavailable'));
    await expect(appointmentReminderJob.run(context)).rejects.toThrow(
      'flags unavailable'
    );
    expect(mocks.sweep).not.toHaveBeenCalled();
  });
});
