import { beforeEach, describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({ send: vi.fn(), stub: vi.fn(() => false) }));
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail: io.send }) },
}));
vi.mock('@app/environment/environment.config', () => ({
  ENV_VARS: {
    MAILGUN_SMTP_HOST: '127.0.0.1',
    MAILGUN_SMTP_PORT: '2525',
    MAILGUN_SMTP_LOGIN: 'local',
    MAILGUN_SMTP_PASSWORD: 'local',
    FROM_EMAIL: 'sender@example.test',
  },
}));
vi.mock('@app/email-handler/email-dev-sink', () => ({
  shouldStubEmailSend: io.stub,
}));
vi.mock('@app/email-handler/mailgun-daily-limit.breaker', () => ({
  isMailgunDailyLimited: () => false,
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));

import { sendEmailViaSmtp } from './smtp';
const params = {
  to: 'recipient@example.test',
  subject: 'Welcome',
  text: 'test',
  html: '<p>test</p>',
};
describe('SMTP acceptance evidence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    io.stub.mockReturnValue(false);
  });
  it('returns the message id only when the recipient was accepted', async () => {
    io.send.mockResolvedValue({
      messageId: '<id@example.test>',
      accepted: ['recipient@example.test'],
      rejected: [],
    });
    await expect(sendEmailViaSmtp(params)).resolves.toBe('<id@example.test>');
  });
  it('does not report delivery when the recipient was not accepted', async () => {
    io.send.mockResolvedValue({
      messageId: '<id@example.test>',
      accepted: [],
      rejected: ['recipient@example.test'],
    });
    await expect(sendEmailViaSmtp(params)).rejects.toThrow(
      'SMTP did not confirm the recipient'
    );
  });
  it('does not report a stub as a delivery', async () => {
    io.stub.mockReturnValue(true);
    await expect(sendEmailViaSmtp(params)).resolves.toBeNull();
    expect(io.send).not.toHaveBeenCalled();
  });
});
