import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractBodyValidator } from '@kernel/policies/validation/contract.validation';
import {
  cloudinaryWriteCloudForMode,
  isCloudinaryAssetUrl,
} from '@kernel/policies/validation/validation.utils';
import { galleryRecordsPageSchema } from '@kernel/domain/gallery/gallery.contract-schemas';
import { userAvatarSetSchema } from '@kernel/domain/user/user-avatar.contract-schemas';
import { GALLERY_CONTRACTS } from '@kernel/domain/gallery/gallery.contracts';
import { VISIT_CONTRACTS } from '@kernel/domain/visit/visit.contracts';
import { USER_AVATAR_CONTRACTS } from '@kernel/domain/user/user-avatar.contracts';
import { ACCOUNT_CONTRACTS } from '@kernel/domain/account/account.contracts';
import { SESSION_CONTAINER_CONTRACTS } from '@kernel/domain/session-container/session-container.contracts';
import { SALON_PROFILE_CONTRACTS } from '@kernel/domain/salon-profile/salon-profile.contracts';

const oldUrl =
  'https://res.cloudinary.com/example-cloud/image/upload/v1/nailfolio/photo.jpg';
const devUrl =
  'https://res.cloudinary.com/example-cloud-dev/image/upload/v1/nailfolio/photo.jpg';
const cases = [
  {
    contract: GALLERY_CONTRACTS.CREATE_GALLERY_RECORD,
    field: 'asset_url',
    data: { color_ids: ['color'], trait_ids: ['trait'], nail_length: 'MEDIUM' },
  },
  {
    contract: VISIT_CONTRACTS.ADD_VISIT_RESULT_PHOTO,
    field: 'asset_url',
    data: { visit_id: 'visit_123' },
  },
  {
    contract: SESSION_CONTAINER_CONTRACTS.SESSION_CONTAINER_ADD_UPLOAD,
    field: 'asset_url',
    data: { session_id: 'session_123' },
  },
  {
    contract: USER_AVATAR_CONTRACTS.USER_SET_AVATAR,
    field: 'avatar_url',
    data: {},
  },
  {
    contract: ACCOUNT_CONTRACTS.ACCOUNT_SET_AVATAR,
    field: 'avatar_url',
    data: {},
  },
  {
    contract: SALON_PROFILE_CONTRACTS.SALON_PROFILE_SET_LOGO,
    field: 'logo_url',
    data: {},
  },
] as const;
afterEach(() => vi.unstubAllEnvs());

describe('Cloudinary public upload identities', () => {
  it('fixes DEV/STG and PROD, lets PREVIEW opt in, and fails closed for an unknown mode', () => {
    expect(cloudinaryWriteCloudForMode('DEVELOPMENT')).toBe(
      'example-cloud-dev'
    );
    expect(cloudinaryWriteCloudForMode('STAGING', 'example-cloud')).toBe(
      'example-cloud-dev'
    );
    expect(cloudinaryWriteCloudForMode('PRODUCTION', 'example-cloud-dev')).toBe(
      'example-cloud'
    );
    expect(cloudinaryWriteCloudForMode('PREVIEW')).toBe('example-cloud');
    expect(cloudinaryWriteCloudForMode('PREVIEW', 'example-cloud-dev')).toBe(
      'example-cloud-dev'
    );
    expect(cloudinaryWriteCloudForMode('PREVIEW', 'other')).toBeNull();
    expect(cloudinaryWriteCloudForMode('UNKNOWN')).toBeNull();
  });
  it.each(cases)(
    '$contract.key applies the actual backend write identity',
    ({ contract, field, data }) => {
      const body = contractBodyValidator(contract.body);
      for (const [mode, preview, validUrl, rejectedUrl] of [
        ['DEVELOPMENT', '', devUrl, oldUrl],
        ['STAGING', '', devUrl, oldUrl],
        ['PRODUCTION', '', oldUrl, devUrl],
        ['PREVIEW', '', oldUrl, devUrl],
        ['PREVIEW', 'example-cloud-dev', devUrl, oldUrl],
      ]) {
        vi.stubEnv('NODE_ENV_MANUAL', mode);
        vi.stubEnv('CLOUDINARY_WRITE_CLOUD_NAME', preview);
        expect(body({ ...data, [field]: validUrl }).__isValid).toBe(true);
        expect(body({ ...data, [field]: rejectedUrl }).__isValid).toBe(false);
      }
      vi.stubEnv('NODE_ENV_MANUAL', 'UNKNOWN');
      expect(body({ ...data, [field]: oldUrl }).__isValid).toBe(false);
      vi.stubEnv('NODE_ENV_MANUAL', 'PREVIEW');
      vi.stubEnv('CLOUDINARY_WRITE_CLOUD_NAME', 'other');
      expect(body({ ...data, [field]: devUrl }).__isValid).toBe(false);
    }
  );
  it('keeps legacy production gallery and avatar URLs in read responses', () => {
    expect(isCloudinaryAssetUrl(oldUrl)).toBe(true);
    expect(isCloudinaryAssetUrl(devUrl)).toBe(true);
    expect(
      userAvatarSetSchema.safeParse({ user_id: 'owner', avatar_url: oldUrl })
        .success
    ).toBe(true);
    expect(
      galleryRecordsPageSchema.safeParse({
        records: [
          {
            gallery_record_id: 'work',
            asset_url: oldUrl,
            nail_length: 'MEDIUM',
            colors: [],
            traits: [],
            created_at: '2026-01-01T00:00:00.000Z',
            is_pinned: false,
          },
        ],
        nextCursor: null,
      }).success
    ).toBe(true);
  });
  it('leaves an unrelated profile update unchanged', () => {
    vi.stubEnv('NODE_ENV_MANUAL', 'STAGING');
    const body = contractBodyValidator(
      ACCOUNT_CONTRACTS.UPDATE_STYLIST_PROFILE.body
    );
    expect(body({ location: { phone: '+48123456789' } }).__isValid).toBe(true);
  });
  it('allows avatar and logo removal with a null URL', () => {
    vi.stubEnv('NODE_ENV_MANUAL', 'STAGING');
    for (const { contract, field, data } of cases.slice(3)) {
      expect(
        contractBodyValidator(contract.body)({ ...data, [field]: null })
          .__isValid
      ).toBe(true);
    }
  });
});
