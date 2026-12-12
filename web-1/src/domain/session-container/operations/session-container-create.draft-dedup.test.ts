/**
 * createSessionContainer_IO without a stylist: a repeat of the same request inside
 * SESSION_DRAFT_DEDUP_WINDOW_MS returns the first draft (the DECISION at that constant).
 */
import { describe, expect, it, vi } from 'vitest';
import { mockDb } from '../../../test-utils/mockApiHandler';
import {
  createSessionContainer_IO,
  SESSION_DRAFT_DEDUP_WINDOW_MS,
} from './session-container-commands.operations';

const CLIENT_USER_ID = 'usr_client_00000000000001';
const CLIENT_ACCOUNT_ID = 'cli_test_0000000000000001';

const draft = (id: string, name: string | null) => ({
  id,
  client_account_id: CLIENT_ACCOUNT_ID,
  stylist_account_id: null,
  name,
  lifecycle_state: 'DRAFT',
  stylist_note: null,
  client_note: null,
  shared_at: null,
  expires_at: null,
  closed_at: null,
  created_at: new Date(),
  updated_at: new Date(),
});

type Lookup = {
  where: {
    client_account_id: string;
    stylist_account_id: string | null;
    name: string | null;
    lifecycle_state: string;
    created_at: { gte: Date };
  };
};

const scenario = (twin: ReturnType<typeof draft> | null) => {
  const lookups: Lookup[] = [];
  const create = vi.fn(async () => draft('sess_new', 'Pomysły'));
  mockDb({
    stylistAccount: { findMany: async () => [] },
    clientStylistPair: { findMany: async () => [] },
    sessionContainer: {
      findFirst: async (args: Lookup) => {
        lookups.push(args);
        return twin;
      },
      findMany: async () => [],
      create,
    },
    sessionContainerPhoto: { count: async () => 0 },
    sessionContainerUpload: { count: async () => 0 },
  } as unknown as Parameters<typeof mockDb>[0]);
  return { create, lookups };
};

const createDraft = () =>
  createSessionContainer_IO({
    client_user_id: CLIENT_USER_ID,
    client_account_id: CLIENT_ACCOUNT_ID,
    name: 'Pomysły',
  });

describe('createSessionContainer_IO — repeated draft without a stylist', () => {
  it('returns the first draft for a twin request and creates nothing', async () => {
    const before = Date.now();
    const { create, lookups } = scenario(draft('sess_first', 'Pomysły'));

    const result = await createDraft();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.session.id).toBe('sess_first');
      expect(result.data.created).toBe(false);
    }
    expect(create).not.toHaveBeenCalled();

    // A twin is this client's own stylist-less DRAFT with the same name, inside the window.
    const where = lookups[0]?.where;
    expect(where).toMatchObject({
      client_account_id: CLIENT_ACCOUNT_ID,
      stylist_account_id: null,
      name: 'Pomysły',
      lifecycle_state: 'DRAFT',
    });
    const since = where?.created_at.gte.getTime() ?? 0;
    expect(since).toBeGreaterThanOrEqual(
      before - SESSION_DRAFT_DEDUP_WINDOW_MS
    );
    expect(since).toBeLessThanOrEqual(
      Date.now() - SESSION_DRAFT_DEDUP_WINDOW_MS
    );
  });

  it('creates a draft when no twin is inside the window', async () => {
    const { create } = scenario(null);

    const result = await createDraft();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.session.id).toBe('sess_new');
      expect(result.data.created).toBe(true);
    }
    expect(create).toHaveBeenCalledTimes(1);
  });
});
