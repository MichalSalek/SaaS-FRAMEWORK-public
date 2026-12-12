/**
 * addSupportMessage_IO: a repeated identical reply inside SUPPORT_MESSAGE_DEDUP_WINDOW_MS
 * returns the first message instead of storing a second one (the DECISION at that constant).
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';

vi.mock('@app/debugger/error-handler', () => ({ reportIssueBackend: vi.fn() }));

import {
  addSupportMessage_IO,
  SUPPORT_MESSAGE_DEDUP_WINDOW_MS,
} from './support-thread.operations';

const USER_ID = 'usr_test_0000000000000001';
const THREAD_ID = 'thr_test_000000000000001';
const CONTENT = 'Dalej nie działa u mnie.';

type Newest = {
  id: string;
  sender_type: 'USER' | 'SUPPORT';
  content: string;
  created_at: Date;
};

const message = (overrides: Partial<Newest> = {}): Newest => ({
  id: 'msg_first',
  sender_type: 'USER',
  content: CONTENT,
  created_at: new Date(),
  ...overrides,
});

type Lookup = { where: Record<string, unknown>; orderBy?: unknown };

const scenario = ({
  newest,
  status = 'OPEN',
}: {
  newest: Newest | null;
  status?: 'OPEN' | 'CLOSED';
}) => {
  const create = vi.fn(async () => ({ id: 'msg_new' }));
  const update = vi.fn(async () => ({}));
  const newestLookups: Lookup[] = [];
  mockDb({
    // One answer serves both row locks: the user row and the thread row.
    $queryRaw: async () => [
      { id: USER_ID, user_id: USER_ID, status, subject: 'Temat' },
    ],
    supportMessage: {
      findFirst: async (args: Lookup) => {
        // The newest-message read is the only lookup scoped to the thread alone.
        if (Object.keys(args.where).join() === 'thread_id') {
          newestLookups.push(args);
          return newest;
        }
        return null;
      },
      count: async () => 0,
      create,
    },
    supportThread: { update },
  } as unknown as Parameters<typeof mockDb>[0]);
  return { create, update, newestLookups };
};

const send = () =>
  addSupportMessage_IO({
    userId: USER_ID,
    threadId: THREAD_ID,
    content: CONTENT,
  });

describe('addSupportMessage_IO — repeated identical reply', () => {
  it('stores a reply when the thread has no message yet in the window', async () => {
    const { create, update } = scenario({ newest: null });

    expect(await send()).toEqual({
      success: true,
      data: { message_id: 'msg_new', subject: 'Temat', duplicate: false },
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('returns the first message for a twin and writes nothing', async () => {
    const { create, update, newestLookups } = scenario({ newest: message() });

    expect(await send()).toEqual({
      success: true,
      data: { message_id: 'msg_first', subject: 'Temat', duplicate: true },
    });
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    // The newest message of THIS thread, whoever sent it.
    expect(newestLookups[0]).toMatchObject({
      where: { thread_id: THREAD_ID },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
  });

  it('stores the same words again once the team answered in between', async () => {
    // "ok" -> the team asks a question -> "ok" again inside the window is a new reply.
    const { create } = scenario({
      newest: message({ id: 'msg_team', sender_type: 'SUPPORT' }),
    });

    const result = await send();

    expect(result).toMatchObject({
      success: true,
      data: { message_id: 'msg_new', duplicate: false },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('stores a different text and the same text sent after the window', async () => {
    const other = scenario({ newest: message({ content: 'Inna treść.' }) });
    expect(await send()).toMatchObject({ data: { duplicate: false } });
    expect(other.create).toHaveBeenCalledTimes(1);

    const late = scenario({
      newest: message({
        created_at: new Date(
          Date.now() - SUPPORT_MESSAGE_DEDUP_WINDOW_MS - 1_000
        ),
      }),
    });
    expect(await send()).toMatchObject({ data: { duplicate: false } });
    expect(late.create).toHaveBeenCalledTimes(1);
  });

  it('answers the same success for a twin even if the thread closed in between', async () => {
    const { create } = scenario({ newest: message(), status: 'CLOSED' });

    const result = await send();

    expect(result.success).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it('a closed thread still refuses a reply that is not a repeat', async () => {
    const { create } = scenario({ newest: null, status: 'CLOSED' });

    const result = await send();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.type).toBe('SUPPORT_THREAD_CLOSED');
    }
    expect(create).not.toHaveBeenCalled();
  });
});
