import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';

vi.mock('@app/db/db.client', async () => {
  const { appointmentDbMock } = await import('./appointment.pg.db-mock');
  return appointmentDbMock;
});
vi.mock('@domain/visit/operations/visit-session-archive.operations', () => ({
  scheduleSessionVisitArchiveBestEffort: vi.fn(),
}));
import { createAppointment_IO } from '@domain/appointment/operations/appointment-create.operation';
import { setAppointmentStatus_IO } from '@domain/appointment/operations/appointment-transition.operations';
import { listAppointments_IO } from '@domain/appointment/operations/appointment-list.operations';
import {
  appointmentUrl,
  inDays,
  openAppointmentWorld,
  type Actor,
  type AppointmentWorld,
} from './appointment.pg.fixture';

describe.skipIf(!appointmentUrl)(
  'guest appointments, CHECKs and reads on real PostgreSQL',
  () => {
    let world: AppointmentWorld;
    let seeder: PrismaClient;
    beforeAll(async () => {
      world = await openAppointmentWorld();
      seeder = world.seeder;
    }, 120_000);
    afterAll(async () => {
      await world?.close();
    });
    const actors = () => world.actors();
    const pending = (a: Actor, startsAt?: string) => world.pending(a, startsAt);
    const stored = (id: string) => world.stored(id);

    describe('guest appointments and the CHECK constraints', () => {
      it('a stylist writes a guest visit; it is CONFIRMED, has no client and no session', async () => {
        const a = await actors();
        const created = await createAppointment_IO({
          currentUser: a.stylist,
          starts_at: inDays(2),
          guest_name: 'Pani z Instagrama',
        });
        expect(created.success).toBe(true);
        if (!created.success) {
          return;
        }
        expect(await stored(created.data.appointment.id)).toMatchObject({
          client_user_id: null,
          guest_name: 'Pani z Instagrama',
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
          session_id: null,
        });
        expect(created.data.effects).toEqual([]);
        const cancelled = await setAppointmentStatus_IO({
          currentUser: a.stylist,
          appointment_id: created.data.appointment.id,
          revision: 1,
          action: 'CANCEL',
        });
        expect(cancelled.success).toBe(true);
      });

      it('a client cannot create a guest appointment (no counterpart)', async () => {
        const a = await actors();
        const result = await createAppointment_IO({
          currentUser: a.client,
          starts_at: inDays(2),
        });
        expect(result.success).toBe(false);
        expect(
          await seeder.appointment.count({
            where: { stylist_account_id: a.fixture.stylistAccountId },
          })
        ).toBe(0);
      });

      const insertRaw = (
        a: Actor,
        over: {
          client_user_id: string | null;
          guest_name?: string | null;
          proposed_by: 'CLIENT' | 'STYLIST';
          session_id?: string | null;
        }
      ) =>
        seeder.$executeRaw`
        INSERT INTO "Appointment"
          (id, stylist_account_id, client_user_id, guest_name, starts_at, status, proposed_by, session_id, updated_at)
        VALUES (${`raw_${Math.random().toString(36).slice(2)}`}, ${a.fixture.stylistAccountId},
                ${over.client_user_id}, ${over.guest_name ?? null}, now() + interval '2 days',
                'CONFIRMED'::"AppointmentStatus", ${over.proposed_by}::"AccountType",
                ${over.session_id ?? null}, now())`;

      it('rejects a client-made row without client_user_id (Appointment_guest_check)', async () => {
        const a = await actors();
        await expect(
          insertRaw(a, { client_user_id: null, proposed_by: 'CLIENT' })
        ).rejects.toThrow(/Appointment_guest_check/);
      });

      it('rejects a guest row that names a session (Appointment_guest_check)', async () => {
        const a = await actors();
        await expect(
          insertRaw(a, {
            client_user_id: null,
            proposed_by: 'STYLIST',
            session_id: a.fixture.sessionId,
          })
        ).rejects.toThrow(/Appointment_guest_check/);
      });

      it('rejects a guest_name on a row with a client (Appointment_guest_name_check)', async () => {
        const a = await actors();
        await expect(
          insertRaw(a, {
            client_user_id: a.fixture.clientUserId,
            guest_name: 'Pani z Instagrama',
            proposed_by: 'CLIENT',
          })
        ).rejects.toThrow(/Appointment_guest_name_check/);
      });

      it('accepts the legal shapes (positive control for the three rejections above)', async () => {
        const a = await actors();
        await expect(
          insertRaw(a, {
            client_user_id: null,
            guest_name: 'Pani z Instagrama',
            proposed_by: 'STYLIST',
          })
        ).resolves.toBe(1);
        await expect(
          insertRaw(a, {
            client_user_id: a.fixture.clientUserId,
            proposed_by: 'CLIENT',
            session_id: a.fixture.sessionId,
          })
        ).resolves.toBe(1);
      });
    });

    describe('reads', () => {
      it("lists only the caller's own appointments and never another pair's", async () => {
        const mine = await actors();
        const foreign = await actors();
        const own = await pending(mine);
        await pending(foreign);
        const listed = await listAppointments_IO({
          currentUser: mine.client,
          from: new Date(Date.now()).toISOString(),
          to: inDays(30),
        });
        expect(listed.success).toBe(true);
        if (!listed.success) {
          return;
        }
        expect(listed.data.appointments.map(item => item.id)).toEqual([own.id]);
      });
    });
  }
);
