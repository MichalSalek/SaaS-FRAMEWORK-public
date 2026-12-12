// Per-route First Load JS budget (pages router). Runs AFTER `next build --webpack`:
//
//   npm run check:bundle-budget            (reads .next/build-manifest.json + route-budgets.json)
//   npm run check:bundle-budget -- --all   (also lists every route of the manifest)
//   npm run check:bundle-budget -- --dist <dir>   (a build directory other than ./.next)
//
// DECISION: Next 16 no longer prints "First Load JS" (upgrading/version-16.md), so the number is
// recomputed here from the build's own `build-manifest.json`: for a route the browser downloads
// the JS files of `pages['/_app']` (webpack runtime, framework, main, the shared chunks and the
// `_app` chunk) UNION `pages[route]` (page chunk and its shared chunks) plus the two tiny
// `lowPriorityFiles` manifests. `polyfillFiles` is `nomodule` (not fetched by any browser that
// runs this app) and is left out. Size is gzip level 9 of the file on disk, the same measure the
// old build table used; CSS is not counted (it is render-blocking but is budgeted by the CSS
// rules, not here). The budget is on the gzip total so a chunk split alone cannot move it.
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isJs = file => file.endsWith('.js');

/** Unique JS files a first visit to `route` downloads. */
export function firstLoadFiles(manifest, route) {
  const pages = manifest.pages ?? {};
  if (!(route in pages)) {
    return null;
  }
  const files = new Set();
  for (const file of [
    ...(pages['/_app'] ?? []),
    ...pages[route],
    ...(manifest.lowPriorityFiles ?? []),
  ]) {
    if (isJs(file)) {
      files.add(file);
    }
  }
  return [...files];
}

/** Raw and gzip bytes of one route. `readFile` returns a Buffer for a manifest-relative path. */
export function measureRoute(manifest, route, readFile) {
  const files = firstLoadFiles(manifest, route);
  if (files === null) {
    return null;
  }
  let raw = 0;
  let gzip = 0;
  for (const file of files) {
    const bytes = readFile(file);
    raw += bytes.length;
    gzip += gzipSync(bytes, { level: 9 }).length;
  }
  return { raw, gzip, files: files.length };
}

/**
 * Compares measurements with `budgets.routes` ({ route: gzipBytes }).
 * A budgeted route missing from the manifest is a failure: a renamed route must not drop silently
 * out of the check.
 */
export function evaluateBudgets(manifest, budgets, readFile) {
  const rows = [];
  for (const [route, limit] of Object.entries(budgets.routes ?? {})) {
    const measured = measureRoute(manifest, route, readFile);
    if (measured === null) {
      rows.push({ route, limit, status: 'missing' });
    } else {
      rows.push({
        route,
        limit,
        ...measured,
        status: measured.gzip > limit ? 'over' : 'ok',
      });
    }
  }
  return {
    rows,
    ok: rows.every(row => row.status === 'ok'),
  };
}

const kb = bytes => `${(bytes / 1024).toFixed(1)} kB`;

export function formatRows(rows) {
  const lines = [
    'route                          gzip      budget    raw       files  status',
  ];
  for (const row of rows) {
    lines.push(
      [
        row.route.padEnd(30),
        (row.gzip === undefined ? '-' : kb(row.gzip)).padEnd(9),
        (row.limit === undefined ? '-' : kb(row.limit)).padEnd(9),
        (row.raw === undefined ? '-' : kb(row.raw)).padEnd(9),
        String(row.files ?? '-').padEnd(6),
        row.status,
      ].join(' ')
    );
  }
  return lines.join('\n');
}

function run(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distFlag = argv.indexOf('--dist');
  const distDir = path.resolve(
    root,
    distFlag >= 0 && argv[distFlag + 1] ? argv[distFlag + 1] : '.next'
  );
  const manifestPath = path.join(distDir, 'build-manifest.json');
  if (!existsSync(manifestPath)) {
    process.stderr.write(
      `Brak ${manifestPath}: uruchom najpierw build (npm run build:production lub next build --webpack).\n`
    );
    return 2;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const budgets = JSON.parse(
    readFileSync(path.join(root, 'route-budgets.json'), 'utf8')
  );
  const readFile = file => readFileSync(path.join(distDir, file));
  const result = evaluateBudgets(manifest, budgets, readFile);
  process.stdout.write(`${formatRows(result.rows)}\n`);
  if (argv.includes('--all')) {
    const extra = Object.keys(manifest.pages)
      .filter(route => !(route in (budgets.routes ?? {})))
      .map(route => ({
        route,
        ...measureRoute(manifest, route, readFile),
        status: 'unbudgeted',
      }))
      .sort((a, b) => b.gzip - a.gzip);
    process.stdout.write(`\n${formatRows(extra)}\n`);
  }
  if (!result.ok) {
    process.stderr.write(
      'Budżet First Load JS przekroczony albo trasa zniknęła z manifestu. Zmniejsz paczkę; podnoś route-budgets.json tylko świadomie, z uzasadnieniem w commicie.\n'
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
