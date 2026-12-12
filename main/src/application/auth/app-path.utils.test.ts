import { describe, expect, it } from 'vitest';
import {
  isAppZonePath,
  isNativeSitePagePath,
  readLocalePrefix,
  stripLocalePrefix,
} from '@kernel/domain/routing/app-path.utils';

describe('isAppZonePath', () => {
  it.each(['/app', '/app/x', '/en/app', '/de/app/onboarding'] as const)(
    'true for %s',
    path => {
      expect(isAppZonePath(path)).toBe(true);
    }
  );

  it.each(['/apple', '/en/apple', '/fr/app', '/'] as const)(
    'false for %s',
    path => {
      expect(isAppZonePath(path)).toBe(false);
    }
  );
});

describe('stripLocalePrefix / readLocalePrefix', () => {
  it('strips a known locale and keeps the query', () => {
    expect(stripLocalePrefix('/en/app?x')).toBe('/app?x');
  });

  it('reads a non-default locale prefix', () => {
    expect(readLocalePrefix('/de/app')).toBe('de');
  });

  it('returns null when the path is unprefixed', () => {
    expect(readLocalePrefix('/app')).toBeNull();
  });
});

describe('isNativeSitePagePath', () => {
  it.each([
    '/',
    '/app',
    '/en/app/clients',
    '/get-app',
    '/go/app/calendar',
    '/apiary',
    '/developers',
    '/_nextish',
    '/s/jane.doe/gallery',
    '/blog/post/',
  ] as const)('true for %s', path => {
    expect(isNativeSitePagePath(path)).toBe(true);
  });

  it.each([
    '/api',
    '/api/v1/clients',
    '/api/auth/callback/google',
    '/_next/static/chunk.js',
    '/dev',
    '/dev/playground',
    '/sitemap.xml',
    '/robots.txt',
    '/.well-known/assetlinks.json',
    '/apple-touch-icon.png',
    '/en/feed.xml',
  ] as const)('false for %s', path => {
    expect(isNativeSitePagePath(path)).toBe(false);
  });
});
