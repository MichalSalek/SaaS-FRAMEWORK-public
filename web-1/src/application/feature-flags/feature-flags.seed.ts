import { DB_CLIENT } from '@app/db/db.client';
import {
  FEATURE_FLAG_DEFAULTS,
  FEATURE_FLAG_DESCRIPTIONS,
} from '@kernel/domain/feature-flags/feature-flags.config';
import type { FeatureFlagKey } from '@kernel/domain/feature-flags/feature-flags.config';

/**
 * Seed feature flags from SSOT config.
 * Uses createMany + skipDuplicates (idempotent — safe to run multiple times), then brings the
 * descriptions of existing rows in line with the kernel.
 */
export const seedFeatureFlags = async (): Promise<void> => {
  const entries = Object.entries(FEATURE_FLAG_DEFAULTS) as Array<
    [FeatureFlagKey, boolean]
  >;

  await DB_CLIENT.use.featureFlag.createMany({
    data: entries.map(([key, is_enabled]) => ({
      key,
      is_enabled,
      description: FEATURE_FLAG_DESCRIPTIONS[key] ?? null,
    })),
    skipDuplicates: true,
  });

  // DECISION: the kernel description wins over the stored one, so a rewritten description reaches
  // rows created by an older seed. Only `description` is synced; `is_enabled` stays the admin's
  // choice. `updated_at` is passed through unchanged, because the admin list shows it as the date
  // of the last toggle. Only rows whose text differs are written, so a normal boot writes nothing.
  const stored = await DB_CLIENT.use.featureFlag.findMany({
    select: { key: true, description: true, updated_at: true },
  });
  for (const row of stored) {
    const description =
      (FEATURE_FLAG_DESCRIPTIONS as Partial<Record<string, string>>)[row.key] ??
      null;
    if (description === null || description === row.description) {
      continue;
    }
    await DB_CLIENT.use.featureFlag.update({
      where: { key: row.key },
      data: { description, updated_at: row.updated_at },
    });
  }

  // DECISION: de-seed reconcile deletes flags that vanished from the kernel SSOT. All rows come
  // from FEATURE_FLAG_DEFAULTS (admin only toggles existing flags, never creates), so a key
  // outside the current SSOT is a stale orphan, and nothing references FeatureFlag by FK.
  // Idempotent. SAFETY: `notIn: []` would match everything, so the empty set is guarded against
  // a table wipe on boot.
  const flagKernelKeys = Object.keys(FEATURE_FLAG_DEFAULTS);
  if (flagKernelKeys.length > 0) {
    await DB_CLIENT.use.featureFlag.deleteMany({
      where: { key: { notIn: flagKernelKeys } },
    });
  }
};
