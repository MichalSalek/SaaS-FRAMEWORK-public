// @vitest-environment node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import guard from './isolation-level-in-write-tx.mjs';
import { createRuleTester } from '../rule-tester.mjs';

const tester = createRuleTester();
const options = [guard.blocks[0].options];
const SAMPLE = 'src/domain/fixture/sample.ts';
const WRITE_TX = 'src/application/db/with-write-tx.ts';
const at = (code, filename = SAMPLE) => ({ code, filename, options });
const bad = (code, line, filename = SAMPLE) => ({
  ...at(code, filename),
  errors: [{ messageId: 'isolation', line }],
});

tester.run('nf/isolation-level-in-write-tx', guard.rule, {
  valid: [
    // the sanctioned door: withWriteTx takes the level
    at(
      "await withWriteTx(async tx => tx.user.count(), { isolationLevel: 'Serializable' });"
    ),
    // a transaction without a level, with and without other options
    at('await DB_CLIENT.use.$transaction(async tx => tx.user.count());'),
    at(
      'await DB_CLIENT.use.$transaction(async tx => tx.user.count(), { timeout: 25000, maxWait: 5000 });'
    ),
    // the array form takes no options object here
    at('await DB_CLIENT.use.$transaction([a, b]);'),
    // options built elsewhere and passed by name: the helper module does exactly this
    at('await DB_CLIENT.use.$transaction(fn, txOptions);', WRITE_TX),
    at(
      "await DB_CLIENT.use.$transaction(fn, { isolationLevel: 'Serializable' });",
      WRITE_TX
    ),
    // the first argument is not an options object
    at("await db.$transaction({ isolationLevel: 'Serializable' });"),
    // another method that merely takes an isolationLevel
    at("await db.runIn(fn, { isolationLevel: 'Serializable' });"),
    // the word in a comment or a string is not a property
    at(
      "// $transaction(fn, { isolationLevel: 'Serializable' }) is wrapped by withWriteTx\nconst note = 'isolationLevel';"
    ),
    // justified escape on the property line, and 15 lines above it
    at(
      "await db.$transaction(fn, {\n  // isolation-level-allow: replays a Serializable dump in a script (no retry wanted)\n  isolationLevel: 'Serializable',\n});"
    ),
    at(
      `// isolation-level-allow: window edge\n${'\n'.repeat(14)}await db.$transaction(fn, { isolationLevel: 'Serializable' });`
    ),
  ],
  invalid: [
    bad(
      "await DB_CLIENT.use.$transaction(async tx => tx.user.count(), { isolationLevel: 'Serializable' });",
      1
    ),
    // each level, multi-line call: the report points at the property
    bad(
      "await DB_CLIENT.use.$transaction(\n  async tx => tx.user.count(),\n  { isolationLevel: 'RepeatableRead' }\n);",
      3
    ),
    // alongside other options
    bad(
      "await db.$transaction(fn, { timeout: 1000, isolationLevel: 'Serializable' });",
      1
    ),
    // quoted key, computed method name, optional call
    bad("await db.$transaction(fn, { 'isolationLevel': 'Serializable' });", 1),
    bad("await db['$transaction'](fn, { isolationLevel: 'Serializable' });", 1),
    bad("await db?.$transaction(fn, { isolationLevel: 'Serializable' });", 1),
    // a typed cast value does not hide it
    bad(
      "await db.$transaction(fn, { isolationLevel: 'Serializable' as const });",
      1
    ),
    // the helper module is the only exemption: the same call elsewhere in application/ is a finding
    bad(
      "await db.$transaction(fn, { isolationLevel: 'Serializable' });",
      1,
      'src/application/db/lock-rows.ts'
    ),
    // a bare escape is a finding, and does not excuse the call
    {
      ...at(
        "// isolation-level-allow:\nawait db.$transaction(fn, { isolationLevel: 'Serializable' });"
      ),
      errors: [
        { messageId: 'bareEscape', line: 1 },
        { messageId: 'isolation', line: 2 },
      ],
    },
    // escape 16 lines above is out of the window
    bad(
      `// isolation-level-allow: too far\n${'\n'.repeat(15)}await db.$transaction(fn, { isolationLevel: 'Serializable' });`,
      17
    ),
  ],
});

it('names the helper module in `paths`, and it exists', () => {
  const workspace = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
  );
  expect(guard.paths).toContain(WRITE_TX);
  for (const rel of guard.paths) {
    expect(existsSync(path.join(workspace, rel)), rel).toBe(true);
  }
});
