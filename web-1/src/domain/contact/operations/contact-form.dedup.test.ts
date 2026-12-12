/**
 * submitContactForm_IO: the same message sent twice reaches the team once (the DECISION at
 * contactRequestKey).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendLifecycleEmail = vi.hoisted(() => vi.fn());
vi.mock('@app/email-handler/email-transport', () => ({ sendLifecycleEmail }));
vi.mock('@app/admin/admin.utils.api', () => ({
  getPrimaryAdminEmail: () => 'team@example.test',
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));
vi.mock('@app/runtime/run-after-response', () => ({
  runAfterResponse: (task: () => Promise<unknown>): void => {
    void task();
  },
}));

import { submitContactForm_IO } from './contact-form.operations';

let serial = 0;
const message = (overrides: Record<string, string> = {}) => ({
  name: 'Ola',
  topic: 'inne' as const,
  email: `ola${serial}@example.test`,
  message: 'Czy mogę zmienić plan w trakcie miesiąca?',
  ...overrides,
});

describe('submitContactForm_IO — the same message sent twice', () => {
  beforeEach(() => {
    // A fresh sender per case: the dedup store is process-wide.
    serial += 1;
    sendLifecycleEmail.mockReset();
    sendLifecycleEmail.mockResolvedValue(true);
  });

  it('a double tap sends one mail and both requests succeed', async () => {
    const [first, second] = await Promise.all([
      submitContactForm_IO(message()),
      submitContactForm_IO(message()),
    ]);

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(sendLifecycleEmail).toHaveBeenCalledTimes(1);
  });

  it('a repeat right after a delivered message sends nothing more', async () => {
    await submitContactForm_IO(message());
    const repeat = await submitContactForm_IO(
      // The address is compared without regard to case.
      message({ email: `OLA${serial}@example.test` })
    );

    expect(repeat.success).toBe(true);
    expect(sendLifecycleEmail).toHaveBeenCalledTimes(1);
  });

  it('a different text from the same sender is a new message', async () => {
    await submitContactForm_IO(message());
    await submitContactForm_IO(
      message({ message: 'I jeszcze jedno pytanie.' })
    );

    expect(sendLifecycleEmail).toHaveBeenCalledTimes(2);
  });

  it('a failed send is not remembered: the repeat sends again', async () => {
    sendLifecycleEmail.mockResolvedValueOnce(false);

    const failed = await submitContactForm_IO(message());
    const retry = await submitContactForm_IO(message());

    expect(failed.success).toBe(false);
    expect(retry.success).toBe(true);
    expect(sendLifecycleEmail).toHaveBeenCalledTimes(2);
  });
});
