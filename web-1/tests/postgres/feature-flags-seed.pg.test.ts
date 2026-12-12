import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type { AuthDb } from './auth-db.fixture';
import { createSessionActivityDb } from './session-activity.fixture';

const state = vi.hoisted(() => ({ client: null as PrismaClient | null }));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!state.client) {
        throw new Error('No test DB');
      }
      return state.client;
    },
  },
}));
import { seedFeatureFlags } from '@app/feature-flags/feature-flags.seed';
import {
  FEATURE_FLAG_DESCRIPTIONS,
  FEATURE_FLAG_KEYS,
} from '@kernel/domain/feature-flags/feature-flags.config';

const url = process.env.SESSION_ACTIVITY_TEST_DATABASE_URL;

describe.skipIf(!url)('feature flag seed on real PostgreSQL', () => {
  let db: AuthDb;
  beforeAll(async () => {
    db = await createSessionActivityDb(url ?? '');
    state.client = db.seeder;
  }, 120_000);
  afterAll(async () => {
    state.client = null;
    await db?.drop();
  });

  it('rewrites a stale description but keeps the toggle and its date', async () => {
    const key = FEATURE_FLAG_KEYS.BOOKING_ENABLED;
    const changedAt = new Date('2026-12-07T10:00:00.000Z');
    await db.seeder.featureFlag.deleteMany({});
    await db.seeder.featureFlag.create({
      data: {
        key,
        is_enabled: true,
        description: 'Visit appointments and calendar (default OFF)',
        updated_at: changedAt,
      },
    });

    await seedFeatureFlags();

    const row = await db.seeder.featureFlag.findUniqueOrThrow({
      where: { key },
    });
    expect(row.description).toBe(FEATURE_FLAG_DESCRIPTIONS[key]);
    expect(row.is_enabled).toBe(true);
    expect(row.updated_at.toISOString()).toBe(changedAt.toISOString());
    expect(await db.seeder.featureFlag.count()).toBe(
      Object.keys(FEATURE_FLAG_DESCRIPTIONS).length
    );
  });
});
