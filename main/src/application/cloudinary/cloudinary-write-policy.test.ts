import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGalleryRecordSchema } from '@kernel/domain/gallery/gallery.contract-schemas';
import { isCloudinaryAssetUrl } from '@kernel/policies/validation/validation.utils';

const oldUrl =
  'https://res.cloudinary.com/example-cloud/image/upload/v1/nailfolio/photo.jpg';
const devUrl =
  'https://res.cloudinary.com/example-cloud-dev/image/upload/v1/nailfolio/photo.jpg';
const input = {
  color_ids: ['color'],
  trait_ids: ['trait'],
  nail_length: 'MEDIUM',
};
afterEach(() => vi.unstubAllEnvs());
describe('browser upload identity', () => {
  it('uses the public client mode rather than the backend variable', () => {
    vi.stubEnv('NODE_ENV_MANUAL', 'PRODUCTION');
    vi.stubEnv('NEXT_PUBLIC_NODE_ENV_MANUAL', 'STAGING');
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: devUrl })
        .success
    ).toBe(true);
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: oldUrl })
        .success
    ).toBe(false);
  });
  it('uses the normal frontend NODE_ENV fallback when no public mode is supplied', () => {
    vi.stubEnv('NEXT_PUBLIC_NODE_ENV_MANUAL', undefined);
    vi.stubEnv('NODE_ENV', 'development');
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: devUrl })
        .success
    ).toBe(true);
  });
  it('uses the configured public identity for PREVIEW and leaves legacy reads valid', () => {
    vi.stubEnv('NEXT_PUBLIC_NODE_ENV_MANUAL', 'PREVIEW');
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'example-cloud-dev');
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: devUrl })
        .success
    ).toBe(true);
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: oldUrl })
        .success
    ).toBe(false);
    expect(isCloudinaryAssetUrl(oldUrl)).toBe(true);
  });
  it('defaults PREVIEW to production and fails closed on an unknown identity', () => {
    vi.stubEnv('NEXT_PUBLIC_NODE_ENV_MANUAL', 'PREVIEW');
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', '');
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: oldUrl })
        .success
    ).toBe(true);
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'unknown');
    expect(
      createGalleryRecordSchema.safeParse({ ...input, asset_url: oldUrl })
        .success
    ).toBe(false);
  });
});
