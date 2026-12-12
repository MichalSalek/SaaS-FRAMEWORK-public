/**
 * createSupportThread_IO: the request carries a category and one
 * message; the thread title is derived by the server and handed back for the
 * admin alert mail.
 */

import { describe, it, expect, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';

vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));

import { createSupportThread_IO } from './support-thread.operations';

const USER_ID = 'usr_test_0000000000000001';

describe('createSupportThread_IO', () => {
  it('stores the category and a title derived from the first line of the message', async () => {
    const create = vi.fn(async (_args: unknown) => ({ id: 'thr_new' }));
    mockDb({
      supportThread: {
        count: async () => 0,
        findFirst: async () => null,
        create,
      },
    });

    const result = await createSupportThread_IO({
      userId: USER_ID,
      category: 'BILLING',
      firstMessage: '  Płatność   nie przeszła\nKarta została odrzucona.',
    });

    expect(result).toEqual({
      success: true,
      data: {
        thread_id: 'thr_new',
        subject: 'Płatność nie przeszła',
        duplicate: false,
      },
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        user_id: USER_ID,
        subject: 'Płatność nie przeszła',
        category: 'BILLING',
        messages: {
          create: {
            sender_type: 'USER',
            // The message itself is stored as written.
            content: '  Płatność   nie przeszła\nKarta została odrzucona.',
          },
        },
      },
    });
    // The read marker is left to its column default (now): a new thread
    // starts as read.
    const data = (create.mock.calls[0]?.[0] as { data: object }).data;
    expect(data).not.toHaveProperty('user_last_read_at');
  });

  it('the hourly limit still refuses before anything is written', async () => {
    const create = vi.fn();
    // The oldest thread in the hour is 50 minutes old, so the window frees in about 10 minutes.
    const oldest = new Date(Date.now() - 50 * 60_000);
    mockDb({
      supportThread: {
        count: async () => 5,
        // The dedup lookup (it filters on messages) finds no twin; the window lookup finds the oldest.
        findFirst: async (args: { where: { messages?: unknown } }) =>
          args.where.messages !== undefined ? null : { created_at: oldest },
        create,
      },
    });

    const result = await createSupportThread_IO({
      userId: USER_ID,
      category: 'QUESTION',
      firstMessage: 'Dzień dobry, mam pytanie o plan.',
    });

    expect(result.success).toBe(false);
    if (!result.success && result.error.type === 'SUPPORT_RATE_LIMITED') {
      expect(result.error.retryAfterSeconds).toBeGreaterThan(590);
      expect(result.error.retryAfterSeconds).toBeLessThanOrEqual(600);
    } else {
      expect.fail('expected SUPPORT_RATE_LIMITED');
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('an identical request within the dedup window returns the first thread and writes nothing', async () => {
    const create = vi.fn();
    const findFirst = vi.fn(
      async (_args: { where: Record<string, unknown> }) => ({
        id: 'thr_first',
      })
    );
    mockDb({ supportThread: { count: async () => 0, findFirst, create } });

    const result = await createSupportThread_IO({
      userId: USER_ID,
      category: 'QUESTION',
      firstMessage: 'Dzień dobry, mam pytanie o plan.',
    });

    expect(result).toEqual({
      success: true,
      data: {
        thread_id: 'thr_first',
        subject: 'Dzień dobry, mam pytanie o plan.',
        duplicate: true,
      },
    });
    expect(findFirst.mock.calls[0]?.[0].where).toMatchObject({
      user_id: USER_ID,
      category: 'QUESTION',
      messages: {
        some: {
          sender_type: 'USER',
          content: 'Dzień dobry, mam pytanie o plan.',
        },
      },
    });
    expect(create).not.toHaveBeenCalled();
  });
});
