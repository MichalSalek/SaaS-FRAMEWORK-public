import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, string | null>;
type Where = Record<string, unknown>;

// A fake that EVALUATES the where clause, so a reader that asks the wrong question fails here.
const h = vi.hoisted(() => {
  const state = {
    tables: {} as Record<string, Row[]>,
    reads: [] as Array<{ table: string; where: Where }>,
    failOn: null as string | null,
  };
  const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([key, condition]) => {
      if (key === 'NOT') {
        return (condition as Where[]).every(not => !matches(row, not));
      }
      const value = row[key] ?? null;
      if (condition === null) {
        return value === null;
      }
      const rule = condition as {
        in?: string[];
        not?: null;
        startsWith?: string;
      };
      if (rule.in !== undefined) {
        return value !== null && rule.in.includes(value);
      }
      if (rule.startsWith !== undefined) {
        return value !== null && value.startsWith(rule.startsWith);
      }
      return 'not' in rule ? value !== null : false;
    });
  const table = (name: string) => ({
    findMany: async ({ where }: { where: Where }) => {
      state.reads.push({ table: name, where });
      if (state.failOn === name) {
        throw new Error('connection terminated');
      }
      return (state.tables[name] ?? []).filter(row => matches(row, where));
    },
  });
  return Object.assign(state, { table });
});

vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    use: {
      galleryRecord: h.table('galleryRecord'),
      visitResultPhoto: h.table('visitResultPhoto'),
      stylistAccount: h.table('stylistAccount'),
      user: h.table('user'),
      sessionContainerUpload: h.table('sessionContainerUpload'),
    },
  },
}));

import {
  ALL_ASSET_REFERENCE_SOURCES,
  findReferencedPublicIds,
} from './asset-references.reader';

const BASE = 'https://res.cloudinary.com/cloud/image/upload';
const CANONICAL = `${BASE}/v1700000000/nailfolio/a.jpg`;
// The parser cannot decompose this one; it still names `nailfolio/a`.
const OPAQUE = 'https://legacy.example/files/nailfolio/a/original';

describe('findReferencedPublicIds: index first, rows without an id second', () => {
  beforeEach(() => {
    h.tables = {};
    h.reads = [];
    h.failOn = null;
  });

  it.each([
    ['galleryRecord', { public_id: 'nailfolio/a', asset_url: CANONICAL }],
    ['visitResultPhoto', { public_id: 'nailfolio/a', asset_url: CANONICAL }],
    ['stylistAccount', { avatar_public_id: 'nailfolio/a' }],
    ['stylistAccount', { salon_logo_public_id: 'nailfolio/a' }],
    ['user', { avatar_public_id: 'nailfolio/a' }],
    ['sessionContainerUpload', { public_id: 'nailfolio/a' }],
  ])('a filled id column of %s protects the file', async (name, row) => {
    h.tables[name] = [row as Row];
    const referenced = await findReferencedPublicIds([
      'nailfolio/a',
      'nailfolio/b',
    ]);
    expect([...referenced]).toEqual(['nailfolio/a']);
  });

  it.each([
    ['galleryRecord', { public_id: null, asset_url: CANONICAL }],
    ['galleryRecord', { public_id: null, asset_url: OPAQUE }],
    ['visitResultPhoto', { public_id: null, asset_url: OPAQUE }],
    ['stylistAccount', { avatar_public_id: null, avatar_url: OPAQUE }],
    [
      'stylistAccount',
      { salon_logo_public_id: null, salon_logo_url: CANONICAL },
    ],
    ['user', { avatar_public_id: null, avatar_url: OPAQUE }],
    ['user', { image: CANONICAL }],
    ['user', { image: OPAQUE }],
  ])(
    'a row of %s WITHOUT an id still protects the file it names',
    async (name, row) => {
      h.tables[name] = [row as Row];
      const referenced = await findReferencedPublicIds([
        'nailfolio/a',
        'nailfolio/b',
      ]);
      expect([...referenced]).toEqual(['nailfolio/a']);
    }
  );

  it('asks only for the candidates and for rows without an id, never for a whole table', async () => {
    await findReferencedPublicIds(['nailfolio/a']);
    expect(h.reads.length).toBeGreaterThan(0);
    for (const read of h.reads) {
      expect(Object.keys(read.where).length).toBeGreaterThan(0);
      const narrowing = JSON.stringify(read.where);
      expect(
        narrowing.includes('"in":["nailfolio/a"]') ||
          narrowing.includes(':null')
      ).toBe(true);
    }
    // user.image has no id column: every non-null value except the provider's own host.
    expect(h.reads).toContainEqual({
      table: 'user',
      where: {
        image: { not: null },
        NOT: [{ image: { startsWith: 'https://lh3.googleusercontent.com/' } }],
      },
    });
  });

  it("leaves the sign-in provider's own images out, and nothing else", async () => {
    h.tables.user = [
      { image: 'https://lh3.googleusercontent.com/a/nailfolio/a' },
      { image: 'https://lh3.googleusercontent.com.evil.test/nailfolio/b' },
    ];
    const referenced = await findReferencedPublicIds([
      'nailfolio/a',
      'nailfolio/b',
    ]);
    expect([...referenced]).toEqual(['nailfolio/b']);
  });

  it('skips the second path once every candidate is held by an indexed column', async () => {
    h.tables.galleryRecord = [
      { public_id: 'nailfolio/a', asset_url: CANONICAL },
    ];
    await findReferencedPublicIds(['nailfolio/a']);
    expect(
      h.reads.every(read => !JSON.stringify(read.where).includes(':null'))
    ).toBe(true);
  });

  it('reads only the requested sources', async () => {
    h.tables.galleryRecord = [
      { public_id: 'nailfolio/a', asset_url: CANONICAL },
    ];
    const referenced = await findReferencedPublicIds(
      ['nailfolio/a'],
      ALL_ASSET_REFERENCE_SOURCES.filter(source => source !== 'gallery')
    );
    expect(referenced.size).toBe(0);
    expect(h.reads.some(read => read.table === 'galleryRecord')).toBe(false);
  });

  it('a failed read throws instead of answering "unreferenced"', async () => {
    h.failOn = 'visitResultPhoto';
    await expect(findReferencedPublicIds(['nailfolio/a'])).rejects.toThrow(
      'connection terminated'
    );
  });

  it('issues one read at a time', async () => {
    let active = 0;
    let peak = 0;
    const slow = (name: string) => ({
      findMany: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 1));
        active -= 1;
        return h.tables[name] ?? [];
      },
    });
    const { DB_CLIENT } = await import('@app/db/db.client');
    const use = DB_CLIENT.use as unknown as Record<string, unknown>;
    const original = { ...use };
    for (const name of Object.keys(original)) {
      use[name] = slow(name);
    }
    try {
      await findReferencedPublicIds(['nailfolio/a']);
    } finally {
      Object.assign(use, original);
    }
    expect(peak).toBe(1);
  });
});
