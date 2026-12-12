/**
 * ADMIN LOGS unit tests — adminGetLogs_IO / cleanupOldEventLogs_IO
 * (admin-logs.operations.ts).
 *
 * Pinned behaviors:
 *  - the stats describe ONE set: under a filter, the oldest-record date is computed on the
 *    same `where` as the counter (a filtered counter next to a global date made the panel
 *    show contradictory numbers);
 *  - retention sweeps ghost triage rows (application 'unknown' = a status set on a
 *    fingerprint with no logs) but does NOT touch statuses orphaned by retention;
 *  - retention is scoped to the CURRENT environment (the logs DB is shared by all of them):
 *    age delete, record count and the raw cap delete all carry the environment predicate, and
 *    an UNKNOWN mode skips the cleanup entirely.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeStylistCurrentUser } from '../../../test-utils/fixtures';
import { SystemRoleId } from '@kernel/models/db_models.manual.dto';

const { appLogs, logWrite } = vi.hoisted(() => ({
  logWrite: vi.fn(async () => undefined),
  appLogs: {
    appLogRecord: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
    logIssueStatus: { deleteMany: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
}));

vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: {}, useAppLogs: appLogs },
}));
vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));
vi.mock('@app/environment/environment.utils.api', () => ({
  getEnvironmentMode: vi.fn(() => 'DEVELOPMENT'),
}));
vi.mock('@app/debugger/error-handler-io', () => ({
  createEventLogRecord_IO: logWrite,
}));
vi.mock('./admin-runtime-config.operations', () => ({
  getRuntimeConfigValue: vi.fn(
    async (_key: string, fallback: string) => fallback
  ),
}));

import { reportIssueBackend } from '@app/debugger/error-handler';
import { getEnvironmentMode } from '@app/environment/environment.utils.api';
import {
  adminGetLogs_IO,
  adminSendLog_IO,
  cleanupOldEventLogs_IO,
} from './admin-logs.operations';

const admin = makeStylistCurrentUser({
  user: { id: 'usr_admin_000000000000001', role_id: SystemRoleId.MASTER_ADMIN },
});

describe('adminSendLog_IO observation URL redaction', () => {
  it.each([
    [
      'https://nailfolio.app/api/v1/public/newsletter-confirm/private-token?locale=pl',
      'https://nailfolio.app/api/v1/public/newsletter-confirm/[REDACTED]',
    ],
    [
      'https://nailfolio.app/app/user/account/plan?token=private-token',
      'https://nailfolio.app/app/user/account/plan',
    ],
    [
      'https://nailfolio.app/app/user/account/plan',
      'https://nailfolio.app/app/user/account/plan',
    ],
  ])('sanitizes a client-supplied page URL %s', async (clientUrl, expected) => {
    const result = await adminSendLog_IO({
      body: {
        environment: 'PRODUCTION',
        namespace: 'window.error',
        type: 'error',
        message: 'Client failure',
        payload: '{}',
        user_id: null,
        user_metadata: '{}',
        client_url: clientUrl,
      },
      sessionUserId: null,
    });

    expect(result.success).toBe(true);
    expect(logWrite).toHaveBeenCalledWith(
      expect.objectContaining({ client_url: expected, user_id: null })
    );
  });
});

describe('adminSendLog_IO legacy JSON payload redaction', () => {
  const send = (payload: string) =>
    adminSendLog_IO({
      body: {
        environment: 'PRODUCTION',
        namespace: 'legacy_client',
        type: 'error',
        message: 'Client failure',
        payload,
        user_id: null,
        user_metadata: '{}',
        client_url: '/app',
      },
      sessionUserId: null,
    });
  const stored = () =>
    (logWrite.mock.calls.at(-1) as unknown as [{ payload: string }])[0].payload;

  it('redacts nested note families, secrets and email at the actual sink', async () => {
    await send(
      JSON.stringify({
        request: {
          note: 'secret one',
          importantNote: 'secret two',
          'request-note': 'secret three',
          body: [{ private_notes: 'secret four', email: 'person@example.com' }],
        },
        token: 'secret token',
        code: 'E_TIMEOUT',
      })
    );
    expect(JSON.parse(stored())).toEqual({
      request: {
        note: '[REDACTED]',
        importantNote: '[REDACTED]',
        'request-note': '[REDACTED]',
        body: [{ private_notes: '[REDACTED]', email: '[EMAIL]@example.com' }],
      },
      token: '[REDACTED]',
      code: 'E_TIMEOUT',
    });
  });
  it('scrubs credentials before persisting JSON error-like metadata', async () => {
    await send(
      JSON.stringify({
        exception: {
          message: 'failed at postgres://alice:secret@db.example/test',
          stack: 'stack details',
          code: 'CONNECTION',
        },
      })
    );
    const parsed = JSON.parse(stored());
    expect(stored()).not.toContain('alice:secret');
    expect(parsed.exception).toMatchObject({
      message: 'failed at postgres://[REDACTED]@db.example/test',
      stack: 'stack details',
      code: 'CONNECTION',
    });
  });
  it('redacts before applying the defensive payload cap', async () => {
    await send(
      JSON.stringify({ note: 'never persist', details: 'x'.repeat(9_000) })
    );
    expect(stored()).not.toContain('never persist');
    expect(stored().length).toBe(8_000);
    expect(stored()).toMatch(/\.\.\.\[TRUNCATED\]$/);
  });
  it.each([
    'plain text',
    '{"request":',
    '{\n  "diagnostic": "safe",\n  "status": 502\n}',
  ])('retains unchanged input byte-for-byte: %s', async input => {
    await send(input);
    expect(stored()).toBe(input);
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  appLogs.appLogRecord.findMany.mockResolvedValue([]);
  appLogs.appLogRecord.count.mockResolvedValue(7);
  appLogs.appLogRecord.findFirst.mockResolvedValue({
    created_at: new Date('2026-01-01T00:00:00Z'),
  });
});

describe('adminGetLogs_IO — statystyki zgodne z zawężeniem', () => {
  it('data najstarszego rekordu liczy się na TYM SAMYM where co licznik', async () => {
    const result = await adminGetLogs_IO({
      body: { environment: 'PRODUCTION', application: 'backend' },
      currentUser: admin,
    });

    expect(result.success).toBe(true);
    const where = { environment: 'PRODUCTION', application: 'backend' };
    expect(appLogs.appLogRecord.count).toHaveBeenCalledWith({ where });
    expect(appLogs.appLogRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where })
    );
  });

  it('bez filtra nie dokłada where (licznik idzie po szacunku z pg_class)', async () => {
    appLogs.$queryRaw.mockResolvedValueOnce([{ reltuples: BigInt(1234) }]);

    const result = await adminGetLogs_IO({ body: {}, currentUser: admin });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.totalCount).toBe(1234);
    }
    const args = appLogs.appLogRecord.findFirst.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect('where' in args).toBe(false);
    expect(appLogs.appLogRecord.count).not.toHaveBeenCalled();
  });
});

describe('cleanupOldEventLogs_IO — sprzątanie wierszy-widm triage', () => {
  it('kasuje statusy z opisem `unknown` starsze niż okno retencji', async () => {
    appLogs.appLogRecord.deleteMany.mockResolvedValueOnce({ count: 5 });
    appLogs.appLogRecord.count.mockResolvedValueOnce(0);
    appLogs.logIssueStatus.deleteMany.mockResolvedValueOnce({ count: 2 });

    const result = await cleanupOldEventLogs_IO({ currentUser: admin });

    expect(result.success).toBe(true);
    if (result.success) {
      // The count covers deleted LOGS; ghost rows do not inflate it.
      expect(result.data.deleted).toBe(5);
    }
    const args = appLogs.logIssueStatus.deleteMany.mock.calls[0]?.[0] as {
      where: { application: string; updated_at: { lt: Date } };
    };
    expect(args.where.application).toBe('unknown');
    expect(args.where.updated_at.lt).toBeInstanceOf(Date);
    // The same cutoff as for logs (90 days by default), not "now".
    expect(args.where.updated_at.lt.getTime()).toBeLessThan(Date.now());
  });

  it('nie-admin → ADMIN_INSUFFICIENT_PERMISSIONS, zero kasowania', async () => {
    const result = await cleanupOldEventLogs_IO({
      currentUser: makeStylistCurrentUser({
        user: { role_id: SystemRoleId.STYLIST_ROLE },
      }),
    });

    expect(result.success).toBe(false);
    expect(appLogs.appLogRecord.deleteMany).not.toHaveBeenCalled();
    expect(appLogs.logIssueStatus.deleteMany).not.toHaveBeenCalled();
  });
});

describe('cleanupOldEventLogs_IO — per-environment scoping (shared logs DB)', () => {
  beforeEach(() => {
    vi.mocked(getEnvironmentMode).mockReturnValue('DEVELOPMENT');
  });

  it.each(['DEVELOPMENT', 'STAGING', 'PRODUCTION'] as const)(
    '%s: the age delete and the count carry the environment predicate',
    async mode => {
      vi.mocked(getEnvironmentMode).mockReturnValue(mode);
      appLogs.appLogRecord.deleteMany.mockResolvedValueOnce({ count: 1 });
      appLogs.appLogRecord.count.mockResolvedValueOnce(0);

      await cleanupOldEventLogs_IO({ currentUser: admin });

      expect(appLogs.appLogRecord.deleteMany).toHaveBeenCalledWith({
        where: { environment: mode, created_at: { lt: expect.any(Date) } },
      });
      expect(appLogs.appLogRecord.count).toHaveBeenCalledWith({
        where: { environment: mode },
      });
    }
  );

  it('the record-cap raw delete filters its subquery by environment', async () => {
    vi.mocked(getEnvironmentMode).mockReturnValue('STAGING');
    appLogs.appLogRecord.deleteMany.mockResolvedValueOnce({ count: 0 });
    appLogs.appLogRecord.count.mockResolvedValueOnce(50_100);
    appLogs.$executeRaw.mockResolvedValueOnce(100);

    const result = await cleanupOldEventLogs_IO({ currentUser: admin });

    expect(result.success && result.data.deleted).toBe(100);
    const [strings, ...values] = appLogs.$executeRaw.mock
      .calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toMatch(
      /SELECT id FROM "AppLogRecord"\s+WHERE environment = \?\s+ORDER BY id ASC/
    );
    expect(values).toEqual(['STAGING', 100]);
  });

  it('UNKNOWN mode: nothing is deleted or counted, a warning is reported, success with 0', async () => {
    vi.mocked(getEnvironmentMode).mockReturnValue('UNKNOWN');

    const result = await cleanupOldEventLogs_IO({ currentUser: admin });

    expect(result).toEqual({ success: true, data: { deleted: 0 } });
    expect(appLogs.appLogRecord.deleteMany).not.toHaveBeenCalled();
    expect(appLogs.appLogRecord.count).not.toHaveBeenCalled();
    expect(appLogs.logIssueStatus.deleteMany).not.toHaveBeenCalled();
    expect(appLogs.$executeRaw).not.toHaveBeenCalled();
    expect(reportIssueBackend).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'warn', namespace: 'EVENT_LOG_CLEANUP' })
    );
  });
});
