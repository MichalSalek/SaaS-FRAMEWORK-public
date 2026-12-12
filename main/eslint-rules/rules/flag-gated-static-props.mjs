// nf/flag-gated-static-props — a static page never answers 404 or redirects because of a flag.
//
// In `getStaticProps` under src/pages, a `return { notFound }` or `return { redirect }` inside a
// branch whose condition reads a runtime feature flag (a value from the server-feature-flags
// helpers, or a direct call to them) is an error. Such a notFound lands in the prerender
// manifest per locale and outlived the flag on production (/en and /de of the calendar stayed
// 404 after the flag went ON); Next rejects the redirect at prerender. The page passes the flag
// as a prop and FeatureFlagGate decides in the browser. A notFound for missing data (a blog slug
// absent in this locale) is not tied to a flag and stays allowed.
import { countSite } from '../lib.mjs';

const FLAG_MODULE = /feature-flags\/server-feature-flags$/;
const WRAPPERS = new Set([
  'AwaitExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'ChainExpression',
]);

function isFunction(node) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

/** `function getStaticProps`, `const getStaticProps = fn` or `const getStaticProps = wrap(fn)`. */
function isStaticPropsFunction(node) {
  if (node.type === 'FunctionDeclaration') {
    return node.id?.name === 'getStaticProps';
  }
  let child = node;
  let parent = node.parent;
  while (
    parent?.type === 'CallExpression' &&
    parent.arguments.includes(child)
  ) {
    child = parent;
    parent = parent.parent;
  }
  return (
    parent?.type === 'VariableDeclarator' &&
    parent.init === child &&
    parent.id.type === 'Identifier' &&
    parent.id.name === 'getStaticProps'
  );
}

function children(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (key === 'parent') {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item.type === 'string') {
          out.push(item);
        }
      }
    } else if (value && typeof value.type === 'string') {
      out.push(value);
    }
  }
  return out;
}

function walk(node, visit) {
  visit(node);
  for (const child of children(node)) {
    walk(child, visit);
  }
}

function patternNames(pattern, out = []) {
  walk(pattern, n => {
    if (n.type === 'Identifier') {
      out.push(n.name);
    }
  });
  return out;
}

function hasFlagKey(object) {
  return object.properties.find(
    p =>
      p.type === 'Property' &&
      !p.computed &&
      ((p.key.type === 'Identifier' &&
        (p.key.name === 'notFound' || p.key.name === 'redirect')) ||
        (p.key.type === 'Literal' &&
          (p.key.value === 'notFound' || p.key.value === 'redirect')))
  );
}

const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'getStaticProps must not return notFound or redirect because of a feature flag.',
    },
    schema: [],
    messages: {
      flagGate:
        'A static page must not return {{key}} because of a feature flag: pass the flag as a prop and wrap the page in FeatureFlagGate (application/feature-flags/FeatureFlagGate.controller.tsx).',
    },
  },
  create(context) {
    const flagFns = new Set();
    const flagNamespaces = new Set();

    function analyze(fn) {
      countSite('flag-gated-static-props');
      const tainted = new Set();
      const readsFlag = expr => {
        let found = false;
        walk(expr, n => {
          if (found) {
            return;
          }
          if (n.type === 'Identifier' && tainted.has(n.name)) {
            found = true;
          } else if (n.type === 'CallExpression') {
            const callee = n.callee;
            if (callee.type === 'Identifier' && flagFns.has(callee.name)) {
              found = true;
            } else if (
              callee.type === 'MemberExpression' &&
              callee.object.type === 'Identifier' &&
              flagNamespaces.has(callee.object.name)
            ) {
              found = true;
            }
          }
        });
        return found;
      };

      // Taint every name that carries a flag value (declarations, destructuring, reassignment,
      // aliasing), to a fixpoint.
      let grew = true;
      while (grew) {
        grew = false;
        walk(fn.body, n => {
          let target = null;
          let source = null;
          if (n.type === 'VariableDeclarator' && n.init) {
            target = n.id;
            source = n.init;
          } else if (n.type === 'AssignmentExpression') {
            target = n.left;
            source = n.right;
          }
          if (target && source && readsFlag(source)) {
            for (const name of patternNames(target)) {
              if (!tainted.has(name)) {
                tainted.add(name);
                grew = true;
              }
            }
          }
        });
      }

      const report = (object, conditions) => {
        const prop = hasFlagKey(object);
        if (prop && conditions.some(readsFlag)) {
          context.report({
            node: prop,
            messageId: 'flagGate',
            data: { key: prop.key.name ?? prop.key.value },
          });
        }
      };
      const returned = (expr, conditions) => {
        if (!expr) {
          return;
        }
        if (WRAPPERS.has(expr.type)) {
          returned(expr.argument ?? expr.expression, conditions);
        } else if (expr.type === 'ObjectExpression') {
          report(expr, conditions);
        } else if (expr.type === 'ConditionalExpression') {
          returned(expr.consequent, [...conditions, expr.test]);
          returned(expr.alternate, [...conditions, expr.test]);
        } else if (expr.type === 'LogicalExpression') {
          returned(expr.right, [...conditions, expr.left]);
        }
      };
      // Conditions that decide whether control reaches `node`: enclosing branches, and earlier
      // `if (...) return` statements in every enclosing block (the inverted early return).
      const conditionsOf = node => {
        const conditions = [];
        let child = node;
        for (let a = node.parent; a && a !== fn; a = a.parent) {
          if (a.type === 'IfStatement' || a.type === 'ConditionalExpression') {
            conditions.push(a.test);
          }
          if (a.type === 'BlockStatement') {
            for (const statement of a.body) {
              if (statement === child) {
                break;
              }
              if (statement.type === 'IfStatement') {
                let returns = false;
                walk(statement, n => {
                  returns ||= n.type === 'ReturnStatement';
                });
                if (returns) {
                  conditions.push(statement.test);
                }
              }
            }
          }
          child = a;
        }
        return conditions;
      };

      if (fn.body.type !== 'BlockStatement') {
        returned(fn.body, []);
        return;
      }
      walk(fn.body, n => {
        if (n.type === 'ReturnStatement') {
          let owner = n.parent;
          while (owner && !isFunction(owner)) {
            owner = owner.parent;
          }
          if (owner === fn) {
            returned(n.argument, conditionsOf(n));
          }
        }
      });
    }

    return {
      ImportDeclaration(node) {
        if (FLAG_MODULE.test(String(node.source.value))) {
          for (const spec of node.specifiers) {
            if (spec.type === 'ImportNamespaceSpecifier') {
              flagNamespaces.add(spec.local.name);
            } else {
              flagFns.add(spec.local.name);
            }
          }
        }
      },
      ':function'(node) {
        if (isStaticPropsFunction(node)) {
          analyze(node);
        }
      },
    };
  },
};

export default {
  name: 'flag-gated-static-props',
  rule,
  blocks: [{ files: ['src/pages/**/*.{ts,tsx}'] }],
  presence: {
    minSites: 60,
    what: 'getStaticProps functions inspected for flag-gated notFound or redirect',
  },
  paths: ['src/application/feature-flags/FeatureFlagGate.controller.tsx'],
};
