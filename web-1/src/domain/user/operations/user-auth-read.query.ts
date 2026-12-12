import { DB_CLIENT } from '@app/db/db.client';
import { narrowUser } from '@kernel/models/type_narrowing';
import type { UserWithRelations } from '@kernel/models/user/user.types';
import { Prisma } from '../../../prisma/js-client';

/**
 * The user row of the request being authenticated, with its two account rows, in ONE statement.
 *
 * DECISION: hand-written SQL instead of `findUnique({ include })`. Prisma loads each relation
 * with its own statement, so the same read was three round trips on every authenticated request
 * (5 statements for a client, 6 for a stylist, before any business logic), and round trips, not
 * query cost, set the request ceiling on a pool of five. `relationJoins` would do it in one, but
 * in 7.10 it is a preview feature that switches every `include` in the application to joins.
 * The select list is generated from the model metadata, so a new column needs no edit here.
 * Used only by `getCurrentUser_IO`; every other caller keeps `getUser_IO`. Equality with
 * `getUser_IO(..., 'minimal')`, field by field, and the statement count are pinned on real
 * Postgres by tests/postgres/auth-hot-path.test.ts.
 */

type AuthReadModel = 'User' | 'StylistAccount' | 'ClientAccount';

/** Scalar types whose raw-query value was compared with the model read on real Postgres. */
const VERIFIED_SCALAR_TYPES: ReadonlySet<string> = new Set([
  'String',
  'Boolean',
  'Int',
  'Float',
  'DateTime',
  'Json',
]);

// The runtime model metadata carries names, kinds, types and column mappings only (no key, list
// or nullability flags), so the key is named here; the parity test fills and compares every column.
const describeModel = (name: AuthReadModel, alias: string, key: string) => {
  const model = Prisma.dmmf.datamodel.models.find(item => item.name === name);
  if (model === undefined) {
    throw new Error(
      `Auth read: model ${name} is missing from the Prisma client`
    );
  }
  const fields = model.fields.filter(field => field.kind !== 'object');
  return {
    alias,
    key,
    table: model.dbName ?? model.name,
    names: fields.map(field => field.name),
    select: fields.map(
      field =>
        `${alias}."${field.dbName ?? field.name}" AS "${alias}__${field.name}"`
    ),
    unverified: fields
      .filter(
        field =>
          field.kind === 'scalar' && !VERIFIED_SCALAR_TYPES.has(field.type)
      )
      .map(field => `${name}.${field.name}: ${field.type}`),
  };
};

const USER = describeModel('User', 'u', 'id');
const STYLIST = describeModel('StylistAccount', 'sa', 'account_id');
const CLIENT = describeModel('ClientAccount', 'ca', 'client_account_id');

/**
 * Columns of a scalar type this read has not been verified for (Decimal, BigInt, Bytes). Must
 * stay empty: add the type to the set above only together with a passing parity run.
 */
export const AUTH_READ_UNVERIFIED_FIELDS: readonly string[] = [
  ...USER.unverified,
  ...STYLIST.unverified,
  ...CLIENT.unverified,
];

// No caller input is interpolated: identifiers come from the generated client, the id is bound.
export const AUTH_USER_SQL = [
  `SELECT ${[...USER.select, ...STYLIST.select, ...CLIENT.select].join(', ')}`,
  `FROM "${USER.table}" u`,
  `LEFT JOIN "${STYLIST.table}" sa ON sa."created_by_user_id" = u."id"`,
  `LEFT JOIN "${CLIENT.table}" ca ON ca."created_by_user_id" = u."id"`,
  `WHERE u."id" = $1`,
  `LIMIT 1`,
].join(' ');

type AuthRow = Record<string, unknown>;

const rowOf = (
  row: AuthRow,
  model: ReturnType<typeof describeModel>
): Record<string, unknown> | null => {
  // LEFT JOIN without a match: every column of that side is NULL, the key included.
  if (row[`${model.alias}__${model.key}`] == null) {
    return null;
  }
  const result: Record<string, unknown> = {};
  for (const name of model.names) {
    result[name] = row[`${model.alias}__${name}`];
  }
  return result;
};

export const readAuthUser_IO = async (
  userId: string
): Promise<UserWithRelations | null> => {
  const rows = await DB_CLIENT.use.$queryRawUnsafe<AuthRow[]>(
    AUTH_USER_SQL,
    userId
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const user = rowOf(row, USER);
  if (user === null) {
    return null;
  }
  return narrowUser<UserWithRelations>(
    {
      ...user,
      stylist_account: rowOf(row, STYLIST),
      client_account: rowOf(row, CLIENT),
    },
    `readAuthUser_IO(id: ${userId})`
  );
};
