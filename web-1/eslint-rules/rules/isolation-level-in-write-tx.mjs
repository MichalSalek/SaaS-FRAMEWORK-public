// nf/isolation-level-in-write-tx — a transaction isolation level is set only through `withWriteTx`
// (application/db/with-write-tx.ts), never as `$transaction(fn, { isolationLevel })` in an operation.
//
// A Serializable or Repeatable Read transaction ends with a serialization failure (40001) under
// ordinary concurrency, not only in an anomaly. Only `withWriteTx` retries that failure with
// jitter; a bare `$transaction` surfaces it to the user as a 409/429. Several operations had
// grown their own retry loops (or none) before this guard. That the callback is database-only (a
// retry re-runs it) is a review matter, stated in the DECISION of with-write-tx.ts.
//
// Read: a `$transaction(...)` call (`x.$transaction`, `x['$transaction']`) whose SECOND argument is
// an object literal with an `isolationLevel` property. Not read: an options object built elsewhere
// and passed by name (the rule sees no property), the options of `withWriteTx` itself, the helper
// module (it hands the level to Prisma), comments. Escape: `isolation-level-allow: <reason>` on the
// property line or up to 15 lines above (a bare marker is itself a violation).
import { countSite, staticPropertyName } from '../lib.mjs';

const ALLOW_RX = /isolation-level-allow:(.*)$/m;
const ESCAPE_WINDOW = 15;

const keyName = key =>
  key?.type === 'Identifier'
    ? key.name
    : key?.type === 'Literal'
      ? key.value
      : null;

const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Set a transaction isolation level through withWriteTx, which retries serialization failures.',
    },
    schema: [
      {
        type: 'object',
        properties: { writeTxModule: { type: 'string' } },
        required: ['writeTxModule'],
        additionalProperties: false,
      },
    ],
    messages: {
      isolation:
        '`$transaction(fn, { isolationLevel })` outside withWriteTx: a 40001/40P01 would reach the user. Use `withWriteTx(fn, { isolationLevel, … })` from application/db/with-write-tx.ts (the callback must be database-only); a bespoke case needs `// isolation-level-allow: <reason>`.',
      bareEscape:
        '`isolation-level-allow:` without a reason: an exception nobody had to justify.',
    },
  },
  create(context) {
    const { writeTxModule } = context.options[0];
    const filename = context.filename.replaceAll('\\', '/');
    const isWriteTxModule = filename.endsWith(writeTxModule);
    const sourceCode = context.sourceCode;

    const escapeLines = [];
    for (const comment of sourceCode.getAllComments()) {
      comment.value.split('\n').forEach((text, offset) => {
        const match = text.match(ALLOW_RX);
        if (!match) {
          return;
        }
        const line = comment.loc.start.line + offset;
        if (/[A-Za-z]/.test(match[1])) {
          escapeLines.push(line);
        } else {
          context.report({ loc: { line, column: 0 }, messageId: 'bareEscape' });
        }
      });
    }
    const escaped = line =>
      escapeLines.some(l => l <= line && line - l <= ESCAPE_WINDOW);

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== 'MemberExpression' ||
          staticPropertyName(callee) !== '$transaction'
        ) {
          return;
        }
        countSite('isolation-level-in-write-tx');
        const options = node.arguments[1];
        if (isWriteTxModule || options?.type !== 'ObjectExpression') {
          return;
        }
        for (const property of options.properties) {
          if (
            property.type === 'Property' &&
            keyName(property.key) === 'isolationLevel' &&
            !escaped(property.loc.start.line)
          ) {
            context.report({ node: property, messageId: 'isolation' });
          }
        }
      },
    };
  },
};

export default {
  name: 'isolation-level-in-write-tx',
  rule,
  blocks: [
    {
      // Root: all of web-1/src (the generated Prisma clients and the READONLY kernel copy are global
      // ignores of the workspace config). Unit tests mock `$transaction` and may spell any options.
      files: ['src/**/*.{ts,tsx}'],
      ignores: ['**/*.test.ts', '**/*.test.tsx', '**/*.d.ts'],
      options: { writeTxModule: 'src/application/db/with-write-tx.ts' },
    },
  ],
  presence: {
    minSites: 65,
    what: '`$transaction(...)` calls in web-1/src',
  },
  paths: ['src/application/db/with-write-tx.ts'],
};
