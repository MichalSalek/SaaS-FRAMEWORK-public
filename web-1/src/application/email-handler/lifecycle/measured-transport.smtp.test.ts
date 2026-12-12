import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  env: {
    RESEND_API_KEY: '',
    MAILGUN_API_KEY: '',
    MAILGUN_DOMAIN: '',
    MAILGUN_API_BASE_URL: '',
    FROM_EMAIL: 'sender@example.test',
  },
  smtp: vi.fn(),
  mailgun: vi.fn(),
}));
vi.mock('@app/environment/environment.config', () => ({ ENV_VARS: state.env }));
vi.mock('../email-transport', () => ({
  isStagingMailpit: () => false,
  isSmtpConfigured: () => true,
  sendEmailViaSmtp: state.smtp,
}));
vi.mock('../email-circuit-breaker', () => ({ canSendEmail: () => true }));
vi.mock('../email-dev-sink', () => ({ shouldStubEmailSend: () => false }));
vi.mock('mailgun.js', () => ({
  default: class {
    client() {
      return { messages: { create: state.mailgun } };
    }
  },
}));

import { sendMeasuredLifecycleMessage } from './measured-transport';
import { decideOutboxRow } from '../outbox/email-outbox.policy';

const params = {
  to: 'own@example.test',
  subject: 'Welcome',
  text: 'text',
  html: '<p>text</p>',
};
describe('measured SMTP fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.env.RESEND_API_KEY = '';
    state.env.MAILGUN_API_KEY = '';
    state.env.MAILGUN_DOMAIN = '';
    state.env.MAILGUN_API_BASE_URL = '';
    state.smtp.mockResolvedValue('<smtp-1@localhost>');
  });

  it('delivers with SMTP-only configuration and records provider before the call', async () => {
    const before = vi.fn(
      async (_provider: 'resend' | 'mailgun' | 'mailpit' | 'smtp') => {}
    );
    const result = await sendMeasuredLifecycleMessage(
      { id: 'm1', templateId: 'welcome' },
      params,
      'TRANSACTIONAL',
      { beforeProviderCall: before }
    );
    expect(result).toEqual({
      status: 'accepted',
      provider: 'smtp',
      providerMessageId: '<smtp-1@localhost>',
    });
    expect(state.smtp).toHaveBeenCalledWith(params);
    expect(before.mock.calls.map(([provider]) => provider)).toEqual([
      'mailgun',
      'smtp',
    ]);
    expect(before.mock.invocationCallOrder[1]).toBeLessThan(
      state.smtp.mock.invocationCallOrder[0] ?? 0
    );
  });

  it('falls back after definitive Mailgun rejection', async () => {
    Object.assign(state.env, {
      MAILGUN_API_KEY: 'local',
      MAILGUN_DOMAIN: 'local.test',
      MAILGUN_API_BASE_URL: 'http://localhost',
    });
    state.mailgun.mockRejectedValue({ status: 422 });
    expect(
      await sendMeasuredLifecycleMessage(
        { id: 'm1', templateId: 'welcome' },
        params
      )
    ).toMatchObject({ status: 'accepted', provider: 'smtp' });
  });

  it.each([408, 409, 503])(
    'does not risk duplicate mail after ambiguous Mailgun %i',
    async status => {
      Object.assign(state.env, {
        MAILGUN_API_KEY: 'local',
        MAILGUN_DOMAIN: 'local.test',
        MAILGUN_API_BASE_URL: 'http://localhost',
      });
      state.mailgun.mockRejectedValue({ status });
      expect(
        await sendMeasuredLifecycleMessage(
          { id: 'm1', templateId: 'welcome' },
          params
        )
      ).toMatchObject({ status: 'unknown', provider: 'mailgun' });
      expect(state.smtp).not.toHaveBeenCalled();
    }
  );

  it('holds ambiguous SMTP acceptance for manual reconciliation rather than resending', async () => {
    state.smtp.mockRejectedValue(new Error('connection lost'));
    expect(
      await sendMeasuredLifecycleMessage(
        { id: 'm1', templateId: 'welcome' },
        params
      )
    ).toMatchObject({ status: 'unknown', provider: 'smtp' });
    expect(
      decideOutboxRow(
        {
          status: 'unknown',
          attempts: 1,
          provider: 'smtp',
          createdAt: new Date(),
        },
        new Date()
      )
    ).toEqual({ action: 'dead-letter', reason: 'unknown_unresolved' });
  });
});
