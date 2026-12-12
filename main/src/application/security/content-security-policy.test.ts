import { describe, expect, it } from 'vitest';
import {
  buildCspDirectives,
  buildLocaleRootMetaCsp,
} from './content-security-policy';

const PROD_FRAME = { canEmbedSelf: false, canBeEmbeddedBySelf: false };

const scriptSrc = (directives: string[]): string =>
  directives.find(d => d.startsWith('script-src')) ?? '';

describe('content security policy', () => {
  it('production header: hash-based script-src, no inline or wildcard, framing denied', () => {
    const directives = buildCspDirectives({
      isDev: false,
      nonce: 'unused',
      backendUrl: 'https://api.example.test',
      framePolicy: PROD_FRAME,
    });
    expect(scriptSrc(directives)).toContain("'sha256-");
    expect(scriptSrc(directives)).not.toContain("'unsafe-inline'");
    expect(scriptSrc(directives)).not.toMatch(/(^| )https:( |$)/);
    expect(directives).toContain("frame-ancestors 'none'");
    expect(directives).toContain("form-action 'self'");
    expect(directives.join(' ')).toContain('https://api.example.test');
  });

  it('locale-root meta policy equals the production header without frame-ancestors', () => {
    const header = buildCspDirectives({
      isDev: false,
      nonce: '',
      backendUrl: '',
      framePolicy: PROD_FRAME,
    });
    const meta = buildLocaleRootMetaCsp(PROD_FRAME).split('; ');
    expect(meta.some(d => d.startsWith('frame-ancestors'))).toBe(false);
    expect(scriptSrc(meta)).toBe(scriptSrc(header));
    expect(meta).toContain("form-action 'self'");
    expect(meta).toContain("object-src 'none'");
  });
});
