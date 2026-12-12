// @vitest-environment node
// The reserved `/go/<path>` link space (next.config.mjs redirects()): `/go/<path>` must become
// `/<path>` on the same host, keep the query, and never turn into a protocol-relative URL.
// Uses Next's own path matcher and destination builder, so the pattern is checked the way the
// server compiles it (the live 307 and the i18n locale prefix are not covered).

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config.mjs';

const nodeRequire = createRequire(import.meta.url);
const { getPathMatch } = nodeRequire(
  'next/dist/shared/lib/router/utils/path-match'
) as {
  getPathMatch: (
    path: string,
    options: Record<string, unknown>
  ) => (pathname: string) => false | Record<string, string>;
};
const { prepareDestination } = nodeRequire(
  'next/dist/shared/lib/router/utils/prepare-destination'
) as {
  prepareDestination: (args: {
    appendParamsToQuery: boolean;
    destination: string;
    params: Record<string, string>;
    query: Record<string, string>;
  }) => {
    newUrl: string;
    parsedDestination: { query: Record<string, string> };
  };
};

interface RedirectRule {
  source: string;
  destination: string;
  permanent: boolean;
  has?: unknown;
}

async function resolveGo(
  pathname: string,
  query: Record<string, string> = {}
): Promise<{ location: string; query: Record<string, string> } | null> {
  const rules = (await nextConfig.redirects()) as RedirectRule[];
  for (const rule of rules) {
    if (!rule.source.startsWith('/go') || rule.has !== undefined) {
      continue;
    }
    const params = getPathMatch(rule.source, {
      removeUnnamedParams: true,
      strict: true,
      sensitive: false,
    })(pathname);
    if (params === false) {
      continue;
    }
    expect(rule.permanent).toBe(false);
    const { newUrl, parsedDestination } = prepareDestination({
      appendParamsToQuery: true,
      destination: rule.destination,
      params,
      query,
    });
    return { location: newUrl, query: parsedDestination.query };
  }
  return null;
}

describe('/go/ reserved redirect', () => {
  it.each([
    ['/go/app/calendar', '/app/calendar'],
    ['/go/app', '/app'],
    ['/go/s/jane-doe', '/s/jane-doe'],
    ['/go/get-app', '/get-app'],
    ['/go', '/'],
  ])('%s -> %s on the same host', async (from, to) => {
    expect((await resolveGo(from))?.location).toBe(to);
  });

  it('keeps the query string', async () => {
    const result = await resolveGo('/go/app/calendar', { day: '2026-12-09' });
    expect(result?.query).toMatchObject({ day: '2026-12-09' });
  });

  it.each([
    '/go//evil.com',
    '/go///evil.com',
    '/go/\\evil.com',
    '/go/%2Fevil.com',
    '/go/%5Cevil.com',
    '/go/.evil',
  ])(
    'does not redirect %s (no protocol-relative or host change)',
    async from => {
      expect(await resolveGo(from)).toBeNull();
    }
  );

  it('never produces a location that starts with two slashes or a scheme', async () => {
    for (const from of ['/go/app', '/go/a//b', '/go/x:y', '/go/_next/x']) {
      const result = await resolveGo(from);
      if (result) {
        expect(result.location.startsWith('//')).toBe(false);
        expect(result.location.startsWith('/')).toBe(true);
      }
    }
  });
});
