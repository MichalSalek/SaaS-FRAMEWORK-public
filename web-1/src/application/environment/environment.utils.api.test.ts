import { describe, expect, it, vi } from 'vitest';
import { buildFrontendBaseUrl } from './environment.utils.api';

const configuration = vi.hoisted(() => ({
  FRONTEND_PUBLIC_DOMAIN: '',
  FRONTEND_PUBLIC_PORT: '',
  PUBLIC_URL: '',
  NODE_ENV_MANUAL: '',
}));
vi.mock('./environment.config', () => ({ ENV_VARS: configuration }));

describe('frontend link origin', () => {
  it.each([
    [
      'PREVIEW',
      'localhost',
      '3332',
      'http://localhost:3332',
      'http://localhost:3332',
    ],
    [
      'DEVELOPMENT',
      'localhost, 192.168.1.9:3000',
      '3000',
      'http://localhost:3000',
      'http://localhost:3000',
    ],
    [
      'PREVIEW',
      'localhost',
      '3332',
      'http://localhost:3322',
      'https://localhost:3332',
    ],
    [
      'DEVELOPMENT',
      'dev.example.test',
      '',
      'https://api.dev.example.test',
      'https://dev.example.test',
    ],
    [
      'PRODUCTION',
      'example.test',
      '',
      'http://localhost:3000',
      'https://example.test',
    ],
    [
      'STAGING',
      'localhost',
      '3332',
      'http://localhost:3332',
      'https://localhost:3332',
    ],
  ])(
    'builds the configured %s frontend link for %s:%s using %s',
    (mode, domain, port, publicUrl, expected) => {
      Object.assign(configuration, {
        NODE_ENV_MANUAL: mode,
        FRONTEND_PUBLIC_DOMAIN: domain,
        FRONTEND_PUBLIC_PORT: port,
        PUBLIC_URL: publicUrl,
      });
      expect(buildFrontendBaseUrl()).toBe(expected);
    }
  );
});
