// @vitest-environment node
// Fixture manifests for the route budget checker (scripts/bundle-budget.mjs). No build needed:
// the files are in-memory buffers, so the numbers are exact and the suite stays fast.
import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  evaluateBudgets,
  firstLoadFiles,
  formatRows,
  measureRoute,
} from './bundle-budget.mjs';

// Deterministic, poorly compressible payload so raw and gzip sizes differ and are stable.
const payload = (seed, length) => {
  const bytes = Buffer.alloc(length);
  let state = seed;
  for (let i = 0; i < length; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    bytes[i] = state & 0xff;
  }
  return bytes;
};

const FILES = {
  'static/chunks/webpack-a.js': payload(1, 800),
  'static/chunks/framework-a.js': payload(2, 5000),
  'static/chunks/main-a.js': payload(3, 3000),
  'static/chunks/pages/_app-a.js': payload(4, 4000),
  'static/chunks/shared-1.js': payload(5, 2000),
  'static/chunks/pages/index-a.js': payload(6, 1500),
  'static/chunks/pages/pricing-a.js': payload(7, 1200),
  'static/css/site.css': payload(8, 9000),
  'static/chunks/polyfills-a.js': payload(9, 7000),
  'static/build-id/_buildManifest.js': payload(10, 400),
  'static/build-id/_ssgManifest.js': payload(11, 100),
};

const MANIFEST = {
  polyfillFiles: ['static/chunks/polyfills-a.js'],
  lowPriorityFiles: [
    'static/build-id/_buildManifest.js',
    'static/build-id/_ssgManifest.js',
  ],
  rootMainFiles: [],
  pages: {
    '/_app': [
      'static/chunks/webpack-a.js',
      'static/chunks/framework-a.js',
      'static/chunks/main-a.js',
      'static/css/site.css',
      'static/chunks/pages/_app-a.js',
    ],
    '/': [
      'static/chunks/webpack-a.js',
      'static/chunks/framework-a.js',
      'static/chunks/main-a.js',
      'static/chunks/shared-1.js',
      'static/chunks/pages/index-a.js',
    ],
    '/pricing': [
      'static/chunks/webpack-a.js',
      'static/chunks/framework-a.js',
      'static/chunks/main-a.js',
      'static/chunks/pages/pricing-a.js',
    ],
  },
};

const readFile = file => {
  const bytes = FILES[file];
  if (!bytes) {
    throw new Error(`fixture has no ${file}`);
  }
  return bytes;
};

const gz = file => gzipSync(FILES[file], { level: 9 }).length;

describe('firstLoadFiles', () => {
  it('unions _app and the route, drops CSS and nomodule polyfills, keeps the low priority manifests', () => {
    const files = firstLoadFiles(MANIFEST, '/');
    expect(files).toEqual([
      'static/chunks/webpack-a.js',
      'static/chunks/framework-a.js',
      'static/chunks/main-a.js',
      'static/chunks/pages/_app-a.js',
      'static/chunks/shared-1.js',
      'static/chunks/pages/index-a.js',
      'static/build-id/_buildManifest.js',
      'static/build-id/_ssgManifest.js',
    ]);
    expect(files).not.toContain('static/chunks/polyfills-a.js');
    expect(files).not.toContain('static/css/site.css');
  });

  it('counts a file shared by _app and the route once', () => {
    const files = firstLoadFiles(MANIFEST, '/pricing');
    expect(files.filter(f => f === 'static/chunks/main-a.js')).toHaveLength(1);
  });

  it('returns null for a route the build does not know', () => {
    expect(firstLoadFiles(MANIFEST, '/nope')).toBeNull();
  });
});

describe('measureRoute', () => {
  it('sums raw and gzip bytes of the unique files', () => {
    const measured = measureRoute(MANIFEST, '/pricing', readFile);
    const files = firstLoadFiles(MANIFEST, '/pricing');
    expect(measured.files).toBe(files.length);
    expect(measured.raw).toBe(files.reduce((n, f) => n + FILES[f].length, 0));
    expect(measured.gzip).toBe(files.reduce((n, f) => n + gz(f), 0));
  });
});

describe('evaluateBudgets', () => {
  const exact = measureRoute(MANIFEST, '/', readFile).gzip;

  it('passes at exactly the budget and fails one byte below it', () => {
    const atLimit = evaluateBudgets(
      MANIFEST,
      { routes: { '/': exact } },
      readFile
    );
    expect(atLimit.ok).toBe(true);
    expect(atLimit.rows[0].status).toBe('ok');

    const over = evaluateBudgets(
      MANIFEST,
      { routes: { '/': exact - 1 } },
      readFile
    );
    expect(over.ok).toBe(false);
    expect(over.rows[0].status).toBe('over');
  });

  it('fails when a budgeted route is missing from the manifest', () => {
    const result = evaluateBudgets(
      MANIFEST,
      { routes: { '/': exact, '/renamed': 99999 } },
      readFile
    );
    expect(result.ok).toBe(false);
    expect(result.rows.map(r => r.status)).toEqual(['ok', 'missing']);
  });

  it('formats every row, including a missing route', () => {
    const result = evaluateBudgets(
      MANIFEST,
      { routes: { '/': exact, '/renamed': 1 } },
      readFile
    );
    const text = formatRows(result.rows);
    expect(text).toContain('/renamed');
    expect(text).toContain('missing');
  });
});
