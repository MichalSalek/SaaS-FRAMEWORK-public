import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';
import type { CurrentUser } from '@kernel/models/user/user.types';
import { createAppointment_IO } from '@domain/appointment/operations/appointment-create.operation';
import { setAppointmentStatus_IO } from '@domain/appointment/operations/appointment-transition.operations';
import type { AuthDb } from './auth-db.fixture';
import { appointmentDbHolder } from './appointment.pg.db-mock';
import {
  createSessionActivityDb,
  sessionActivityFixture,
  type SessionActivityFixture,
} from './session-activity.fixture';

/**
 * Shared world of the appointment suites on a real PostgreSQL (PLAN_ZAPISY_I_EXPLORE, "Weryfikacja").
 *
 * The test schema is built from schema.prisma and so has no CHECK constraints: they live only in
 * migration 20261207120000 (see SCHEMA_DECISIONS.md#appointment-model and
 * #db-invariants-in-migrations). `openAppointmentWorld` copies the CHECK clauses from that migration
 * file into the schema, so the text under test is the migration's own. db-invariants.test.ts proves
 * the same CHECKs on a database the real migration runner built.
 */

export const appointmentUrl = process.env.SESSION_ACTIVITY_TEST_DATABASE_URL;
if (appointmentUrl) {
  const parsed = new URL(appointmentUrl);
  if (
    !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname) ||
    !/^\/nf_session_activity_[a-z0-9_]+$/.test(parsed.pathname)
  ) {
    throw new Error(
      'Appointment test requires a dedicated loopback nf_session_activity_* database'
    );
  }
}

const MIGRATION = new URL(
  '../../src/prisma/migrations/20261207120000_appointments/migration.sql',
  import.meta.url
);

/** `CONSTRAINT "<name>" CHECK (<body>)` clauses of the migration, balanced-parenthesis exact. */
export const checkClausesOf = (
  sql: string
): { name: string; body: string }[] => {
  const clauses: { name: string; body: string }[] = [];
  const head = /CONSTRAINT\s+"(Appointment_[a-z_]+_check)"\s+CHECK\s*\(/g;
  for (let match = head.exec(sql); match; match = head.exec(sql)) {
    let depth = 1;
    let index = head.lastIndex;
    while (depth > 0 && index < sql.length) {
      const char = sql[index];
      depth += char === '(' ? 1 : char === ')' ? -1 : 0;
      index += 1;
    }
    clauses.push({
      name: match[1] ?? '',
      body: sql.slice(head.lastIndex, index - 1),
    });
  }
  return clauses;
};

export const DAY = 86_400_000;
export const inDays = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString();

export type Actor = {
  fixture: SessionActivityFixture;
  stylist: CurrentUser;
  client: CurrentUser;
};

type Outcome = { success: true } | { success: false; error: { type: string } };
export const errorOf = (result: Outcome): string | null =>
  result.success ? null : result.error.type;

export const openAppointmentWorld = async () => {
  const db: AuthDb = await createSessionActivityDb(appointmentUrl ?? '');
  const seeder: PrismaClient = db.seeder;
  appointmentDbHolder.clients = [
    seeder,
    db.makeClient().client,
    db.makeClient().client,
  ];
  const clauses = checkClausesOf(readFileSync(MIGRATION, 'utf8'));
  expect(clauses.map(clause => clause.name)).toEqual([
    'Appointment_guest_check',
    'Appointment_guest_name_check',
  ]);
  for (const clause of clauses) {
    await seeder.$executeRawUnsafe(
      `ALTER TABLE "Appointment" ADD CONSTRAINT "${clause.name}" CHECK (${clause.body})`
    );
  }

  /** A fresh client, stylist and ACTIVE pair, as the two roles the operations see. */
  const actors = async (): Promise<Actor> => {
    const fixture = await sessionActivityFixture(db);
    return {
      fixture,
      stylist: {
        ...fixture.stylist,
        account_type: 'STYLIST',
        stylist_account: {
          account_id: fixture.stylistAccountId,
          account_status: 'ACTIVE',
        },
      } as unknown as CurrentUser,
      client: {
        ...fixture.client,
        account_type: 'CLIENT',
      } as unknown as CurrentUser,
    };
  };

  /** A PENDING request of the client, three days ahead. */
  const pending = async (a: Actor, startsAt = inDays(3)) => {
    const result = await createAppointment_IO({
      currentUser: a.client,
      counterpart_id: a.fixture.stylistAccountId,
      starts_at: startsAt,
    });
    if (!result.success) {
      throw new Error(`setup create failed: ${result.error.type}`);
    }
    return result.data.appointment;
  };

  const stored = (id: string) =>
    seeder.appointment.findUniqueOrThrow({ where: { id } });

  const confirm = (a: Actor, id: string, revision: number) =>
    setAppointmentStatus_IO({
      currentUser: a.stylist,
      appointment_id: id,
      revision,
      action: 'CONFIRM',
    });

  return {
    seeder,
    actors,
    pending,
    stored,
    confirm,
    close: async () => {
      appointmentDbHolder.clients = [];
      await db.drop();
    },
  };
};
export type AppointmentWorld = Awaited<ReturnType<typeof openAppointmentWorld>>;
