import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runtimeConfig } = vi.hoisted(() => ({
  runtimeConfig: { findUnique: vi.fn() },
}));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: { use: { runtimeConfig } },
}));
vi.mock('@app/event-log/event-log.client', () => ({
  writeRawEventLog_IO: vi.fn(),
}));

// The in-process cache is module-level, so each case reads a fresh module.
const loadFresh = async () => {
  vi.resetModules();
  return (await import('./admin-runtime-config.operations'))
    .getPublicRuntimeConfig_IO;
};

describe('getPublicRuntimeConfig_IO native update gate', () => {
  beforeEach(() => {
    runtimeConfig.findUnique.mockReset();
  });

  it('defaults every native key to empty (no gate) when no row exists', async () => {
    runtimeConfig.findUnique.mockResolvedValue(null);
    const read = await loadFresh();
    const result = await read();
    expect(result).toEqual({
      success: true,
      data: {
        maintenanceMessage: '',
        maintenanceMode: false,
        verboseLogMode: false,
        nativeMinVersionAndroid: '',
        nativeMinVersionIos: '',
        nativeUpdateUrl: '',
      },
    });
  });

  it('returns the stored minimum versions and update URL, reading only allow-listed keys', async () => {
    const rows: Record<string, string> = {
      NATIVE_MIN_VERSION_ANDROID: '2.1.0',
      NATIVE_MIN_VERSION_IOS: '2.2.0',
      NATIVE_UPDATE_URL: 'https://nailfolio.app/get-app',
      FREE_EMAIL_MODE: 'ON',
    };
    runtimeConfig.findUnique.mockImplementation(
      async ({ where }: { where: { key: string } }) =>
        rows[where.key] === undefined ? null : { value: rows[where.key] }
    );
    const read = await loadFresh();
    const result = await read();
    expect(result.success && result.data).toMatchObject({
      nativeMinVersionAndroid: '2.1.0',
      nativeMinVersionIos: '2.2.0',
      nativeUpdateUrl: 'https://nailfolio.app/get-app',
    });
    const keys = runtimeConfig.findUnique.mock.calls.map(
      ([arg]) => (arg as { where: { key: string } }).where.key
    );
    expect(keys.sort()).toEqual([
      'MAINTENANCE_MESSAGE',
      'MAINTENANCE_MODE',
      'NATIVE_MIN_VERSION_ANDROID',
      'NATIVE_MIN_VERSION_IOS',
      'NATIVE_UPDATE_URL',
      'VERBOSE_LOG_MODE',
    ]);
  });
});
