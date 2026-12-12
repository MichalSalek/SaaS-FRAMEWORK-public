import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/prisma/js-client';

/**
 * PLAN F7: the boot check of the migration-owned invariants is READ-ONLY. Connects as the role
 * the URL names (the matrix script passes a login role with DML rights only) to a database
 * migrated by scripts/db/migrate-deploy.sh, runs the real verifyDbInvariants and proves the role
 * cannot run the DDL the old boot step needed.
 *
 * Run through `npm run db:test:invariants` (throwaway containers), or by hand:
 * DB_INVARIANTS_TEST_DATABASE_URL=postgresql://<dml role>@…/<migrated db> npx vitest run \
 *   --config vitest.postgres.config.ts tests/postgres/db-invariants.test.ts
 * DB_INVARIANTS_MISMATCH_DATABASE_URL points at a database whose SC-2 index has the right name
 * and another predicate (the matrix builds it); the check must not be fooled by the name.
 */

const holder = vi.hoisted(() => ({ client: null as PrismaClient | null }));
vi.mock('@app/db/db.client', () => ({
  DB_CLIENT: {
    get use() {
      if (!holder.client) {
        throw new Error('Test database unavailable');
      }
      return holder.client;
    },
  },
}));

import {
  SESSION_CONTAINER_ACTIVE_PAIR_INDEX,
  verifyDbInvariants,
} from '@app/startup/verify-db-invariants';

const url = process.env.DB_INVARIANTS_TEST_DATABASE_URL;
const mismatchUrl = process.env.DB_INVARIANTS_MISMATCH_DATABASE_URL;

describe.skipIf(!url)('verifyDbInvariants on real Postgres', () => {
  const pool = new Pool({ connectionString: url, max: 2 });

  beforeAll(() => {
    holder.client = new PrismaClient({ adapter: new PrismaPg(pool) });
  });

  afterAll(async () => {
    await holder.client?.$disconnect();
    await pool.end();
  });

  it('finds every invariant created by the migrations', async () => {
    await expect(verifyDbInvariants()).resolves.toEqual([]);
  });

  // The Appointment CHECKs exist only in migration 20261207120000 (the Prisma-built test schema of
  // appointment.pg.test.ts has none). A CHECK fires before the foreign-key triggers, so a row that
  // names no real stylist still proves the CHECK: 23514 = the CHECK, 23503 = the shape passed it.
  const insertAppointment = (over: {
    client_user_id: string | null;
    guest_name?: string | null;
    proposed_by: 'CLIENT' | 'STYLIST';
    session_id?: string | null;
  }) =>
    pool.query(
      `INSERT INTO "Appointment"
         (id, stylist_account_id, client_user_id, guest_name, starts_at, status, proposed_by, session_id, updated_at)
       VALUES ($1, 'no_such_stylist', $2, $3, now() + interval '1 day', 'CONFIRMED', $4::"AccountType", $5, now())`,
      [
        `chk_${Math.random().toString(36).slice(2)}`,
        over.client_user_id,
        over.guest_name ?? null,
        over.proposed_by,
        over.session_id ?? null,
      ]
    );

  it('rejects a client-made appointment without a client (Appointment_guest_check)', async () => {
    await expect(
      insertAppointment({ client_user_id: null, proposed_by: 'CLIENT' })
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'Appointment_guest_check',
    });
  });

  it('rejects a guest appointment that names a session (Appointment_guest_check)', async () => {
    await expect(
      insertAppointment({
        client_user_id: null,
        proposed_by: 'STYLIST',
        session_id: 'some_session',
      })
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'Appointment_guest_check',
    });
  });

  it('rejects a guest_name on an appointment with a client (Appointment_guest_name_check)', async () => {
    await expect(
      insertAppointment({
        client_user_id: 'some_user',
        guest_name: 'Pani z Instagrama',
        proposed_by: 'CLIENT',
      })
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'Appointment_guest_name_check',
    });
  });

  it('lets a stylist-made guest appointment past both CHECKs (stops at the foreign key)', async () => {
    await expect(
      insertAppointment({
        client_user_id: null,
        guest_name: 'Pani z Instagrama',
        proposed_by: 'STYLIST',
      })
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      insertAppointment({ client_user_id: 'some_user', proposed_by: 'CLIENT' })
    ).rejects.toMatchObject({ code: '23503' });
  });

  // Status column CHECKs (migrations 20261208200000 + 20261208200100). Each probe INSERTs inside a
  // transaction that is always rolled back, so a row that passes the CHECK leaves nothing behind;
  // a CHECK fires before the foreign-key triggers: 23514 = the CHECK, 23503 = the value passed it.
  const probe = async (sql: string, params: unknown[]) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql, params);
      return { code: 'ok', constraint: undefined as string | undefined };
    } catch (error) {
      const { code, constraint } = error as {
        code: string;
        constraint?: string;
      };
      return { code, constraint };
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };
  const id = () => `chk_${Math.random().toString(36).slice(2)}`;
  const insertOutbox = (status: string) =>
    probe(
      `INSERT INTO "SessionActivityOutbox" (event_key, pair_id, session_id, message_id, recipient_user_id, kind, status)
       VALUES ($1, 'p', 's', 'm', 'u', (enum_range(NULL::"SessionActivityKind"))[1], $2)`,
      [id(), status]
    );
  const insertEnrollment = (status: string) =>
    probe(
      `INSERT INTO "FreeEmailEnrollment" (id, "accountId", "userId", cohort, version, "startedAt", status)
       VALUES ($1, $1, 'no_such_user', 'new', 'v1', now(), $2)`,
      [id(), status]
    );
  const insertMessage = (status: string, deliveryStatus: string | null) =>
    probe(
      `INSERT INTO "EmailLifecycleMessage"
         (id, "userId", "accountId", family, "ruleId", "templateId", occurrence, "contentVersion", locale, cohort, "ctaIds", status, "deliveryStatus", "scheduledAt")
       VALUES ($1, 'no_such_user', $1, 'f', 'r', 't', 'o', '1', 'pl', 'c', ARRAY[]::text[], $2, $3, now())`,
      [id(), status, deliveryStatus]
    );
  const insertCampaign = (mode: string) =>
    probe(
      `INSERT INTO "EmailLifecycleCampaign" (id, mode, "updatedAt") VALUES ($1, $2, now())`,
      [id(), mode]
    );
  const insertAnnouncement = (type: string) =>
    probe(
      `INSERT INTO "Announcement" (id, title, message, type) VALUES ($1, 't', 'm', $2)`,
      [id(), type]
    );

  it.each([
    ['SessionActivityOutbox_status_check', () => insertOutbox('Pending')],
    ['SessionActivityOutbox_status_check', () => insertOutbox('SENT')],
    ['FreeEmailEnrollment_status_check', () => insertEnrollment('Active')],
    ['EmailLifecycleMessage_status_check', () => insertMessage('sent', null)],
    [
      'EmailLifecycleMessage_deliveryStatus_check',
      () => insertMessage('reserved', 'opened'),
    ],
    ['EmailLifecycleCampaign_mode_check', () => insertCampaign('on')],
    ['Announcement_type_check', () => insertAnnouncement('error')],
  ])('rejects a status outside the set (%s)', async (constraint, run) => {
    await expect(run()).resolves.toEqual({ code: '23514', constraint });
  });

  it('accepts every value the code writes (outbox and campaign rows insert, FK tables stop at the foreign key)', async () => {
    for (const status of [
      'PENDING',
      'SENDING',
      'DELIVERED',
      'SUPPRESSED',
      'FAILED',
    ]) {
      await expect(insertOutbox(status)).resolves.toMatchObject({
        code: 'ok',
      });
    }
    for (const status of ['active', 'finished']) {
      await expect(insertEnrollment(status)).resolves.toMatchObject({
        code: '23503',
      });
    }
    for (const status of [
      'reserved',
      'sending',
      'accepted',
      'rejected',
      'unknown',
      'suppressed',
    ]) {
      await expect(insertMessage(status, null)).resolves.toMatchObject({
        code: '23503',
      });
    }
    for (const delivery of ['delivered', 'delayed', 'bounced', 'complained']) {
      await expect(insertMessage('accepted', delivery)).resolves.toMatchObject({
        code: '23503',
      });
    }
    for (const mode of ['OFF', 'PREVIEW', 'ON']) {
      await expect(insertCampaign(mode)).resolves.toMatchObject({ code: 'ok' });
    }
    for (const type of ['info', 'warning', 'critical']) {
      await expect(insertAnnouncement(type)).resolves.toMatchObject({
        code: 'ok',
      });
    }
  });

  it('keeps the column defaults inside the set', async () => {
    await expect(
      probe(
        `INSERT INTO "SessionActivityOutbox" (event_key, pair_id, session_id, message_id, recipient_user_id, kind)
         VALUES ($1, 'p', 's', 'm', 'u', (enum_range(NULL::"SessionActivityKind"))[1])`,
        [id()]
      )
    ).resolves.toMatchObject({ code: 'ok' });
    await expect(
      probe(
        `INSERT INTO "EmailLifecycleCampaign" (id, "updatedAt") VALUES ($1, now())`,
        [id()]
      )
    ).resolves.toMatchObject({ code: 'ok' });
    await expect(
      probe(
        `INSERT INTO "Announcement" (id, title, message) VALUES ($1, 't', 'm')`,
        [id()]
      )
    ).resolves.toMatchObject({ code: 'ok' });
    await expect(
      probe(
        `INSERT INTO "FreeEmailEnrollment" (id, "accountId", "userId", cohort, version, "startedAt")
         VALUES ($1, $1, 'no_such_user', 'new', 'v1', now())`,
        [id()]
      )
    ).resolves.toMatchObject({ code: '23503' });
    await expect(
      probe(
        `INSERT INTO "EmailLifecycleMessage"
           (id, "userId", "accountId", family, "ruleId", "templateId", occurrence, "contentVersion", locale, cohort, "ctaIds", "scheduledAt")
         VALUES ($1, 'no_such_user', $1, 'f', 'r', 't', 'o', '1', 'pl', 'c', ARRAY[]::text[], now())`,
        [id()]
      )
    ).resolves.toMatchObject({ code: '23503' });
  });

  it('runs as a role that cannot create the index or the CHECK itself', async () => {
    await expect(
      pool.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS "probe_noddl_idx" ON "SessionContainer" ("id")'
      )
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      pool.query(
        'ALTER TABLE "StylistAccount" ADD CONSTRAINT "probe_noddl_ck" CHECK ("view_count" >= 0)'
      )
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe.skipIf(!mismatchUrl)(
  'verifyDbInvariants against a same-named wrong index',
  () => {
    const pool = new Pool({ connectionString: mismatchUrl, max: 2 });

    beforeAll(() => {
      holder.client = new PrismaClient({ adapter: new PrismaPg(pool) });
    });

    afterAll(async () => {
      await holder.client?.$disconnect();
      await pool.end();
    });

    it('reports definition_mismatch, not OK', async () => {
      await expect(verifyDbInvariants()).resolves.toEqual([
        {
          name: SESSION_CONTAINER_ACTIVE_PAIR_INDEX,
          kind: 'definition_mismatch',
        },
      ]);
    });
  }
);
