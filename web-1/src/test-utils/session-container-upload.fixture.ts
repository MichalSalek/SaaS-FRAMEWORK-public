// Shared in-memory DB and helpers of the add-upload / remove-upload unit tests.
// The row lock and the activity write are mocked by the test files (vi.mock of the two modules);
// everything else (state guards, limit, idempotency, detail read) runs for real on this stub.

import { expect, vi } from 'vitest';
import { mockDb } from './mockApiHandler';
import { SessionContainerLifecycleStateValue } from '@kernel/models/db_models.generated.dto';

export const SESSION_ID = 'sess_upload_00000000000001';
export const CLIENT_USER_ID = 'usr_client_00000000000001';
export const CLIENT_ACCOUNT_ID = 'cli_test_0000000000000001';
export const PAST = new Date(Date.now() - 1000);

/** A URL in the DEVELOPMENT write cloud (tests stub NODE_ENV_MANUAL=DEVELOPMENT). */
export const cloudUrl = (name: string, folder = 'nailfolio'): string =>
  `https://res.cloudinary.com/example-cloud-dev/image/upload/v1700000000/${folder}/${name}.jpg`;

export type UploadRow = {
  id: string;
  session_id: string;
  uploaded_by_user_id: string;
  asset_url: string;
  public_id: string;
  width: number | null;
  height: number | null;
  position: number;
  created_at: Date;
};

export const makeUploadRow = (
  n: number,
  overrides: Partial<UploadRow> = {}
): UploadRow => ({
  id: `up_${n}`,
  session_id: SESSION_ID,
  uploaded_by_user_id: CLIENT_USER_ID,
  asset_url: cloudUrl(`u${n}`),
  public_id: `nailfolio/u${n}`,
  width: null,
  height: null,
  position: n,
  created_at: new Date(`2026-01-0${n + 1}T00:00:00.000Z`),
  ...overrides,
});

export const makeSessionRow = (overrides: Record<string, unknown> = {}) => ({
  id: SESSION_ID,
  client_account_id: CLIENT_ACCOUNT_ID,
  stylist_account_id: null,
  name: null,
  lifecycle_state: SessionContainerLifecycleStateValue.DRAFT,
  stylist_note: null,
  client_note: null,
  shared_at: null,
  expires_at: null,
  closed_at: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

/**
 * Installs the DB. `uploads` is the live in-memory table: create/delete/count/findFirst/findMany act on it, so limit and
 * idempotency tests observe real state. `sessionImpl` can change the session between reads (pre-flight vs in-TX).
 */
export const installUploadDb = (
  opts: {
    session?: Record<string, unknown> | null;
    sessionReads?: (Record<string, unknown> | null)[];
    uploads?: UploadRow[];
    createError?: unknown;
    /** Gallery photos in the session (they keep it non-empty on removal). */
    photoCount?: number;
  } = {}
) => {
  const uploads: UploadRow[] = [...(opts.uploads ?? [])];
  const reads = [...(opts.sessionReads ?? [])];
  const session = 'session' in opts ? opts.session : makeSessionRow();
  const calls: string[] = [];
  const update = vi.fn(async (_args: unknown) => session);

  const sessionFindUnique = vi.fn(
    async (args?: { include?: { client_account?: unknown } }) => {
      const next = reads.length > 0 ? reads.shift() : session;
      if (next === null || next === undefined) {
        return null;
      }
      return args?.include?.client_account != null
        ? { ...next, client_account: { created_by_user_id: CLIENT_USER_ID } }
        : next;
    }
  );
  const create = vi.fn(async (args: { data: Partial<UploadRow> }) => {
    calls.push('create');
    if (opts.createError !== undefined) {
      throw opts.createError;
    }
    const row = {
      ...args.data,
      id: `up_new_${uploads.length}`,
      created_at: new Date(),
    } as UploadRow;
    uploads.push(row);
    return row;
  });
  const remove = vi.fn(async (args: { where: { id: string } }) => {
    calls.push('delete');
    const index = uploads.findIndex(row => row.id === args.where.id);
    const [removed] = index >= 0 ? uploads.splice(index, 1) : [];
    return removed;
  });
  const matches = (
    row: UploadRow,
    where: Partial<Pick<UploadRow, 'id' | 'session_id' | 'public_id'>>
  ) =>
    Object.entries(where).every(
      ([key, value]) => row[key as keyof UploadRow] === value
    );

  mockDb({
    sessionContainer: {
      findUnique: sessionFindUnique,
      findUniqueOrThrow: async () => session,
      update,
    },
    sessionContainerUpload: {
      findFirst: async (args: {
        where: Partial<UploadRow>;
        orderBy?: { position: 'desc' };
      }) => {
        calls.push('findFirst');
        const found = uploads.filter(row => matches(row, args.where));
        if (args.orderBy?.position === 'desc') {
          return found.sort((a, b) => b.position - a.position)[0] ?? null;
        }
        return found[0] ?? null;
      },
      count: async () => {
        calls.push('count');
        return uploads.length;
      },
      findMany: async () =>
        [...uploads].sort((a, b) => a.position - b.position),
      create,
      delete: remove,
    },
    sessionContainerPhoto: {
      findMany: async () => [],
      count: async () => opts.photoCount ?? 0,
    },
    galleryRecord: { findMany: async () => [] },
  });
  return { uploads, create, remove, calls, update };
};

/** Asserts the result failed with the given type; returns the error payload NARROWED to that type. */
export const failureOf = <
  TError extends { type: string },
  TType extends TError['type'],
>(
  result: { success: true } | { success: false; error: TError },
  type: TType
): Extract<TError, { type: TType }> => {
  if (result.success) {
    throw new Error(`Expected failure ${type}, got success`);
  }
  expect(result.error.type).toBe(type);
  return result.error as Extract<TError, { type: TType }>;
};
