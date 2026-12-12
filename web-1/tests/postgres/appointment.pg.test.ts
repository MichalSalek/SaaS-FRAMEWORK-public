import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/prisma/js-client';

vi.mock('@app/db/db.client', async () => {
  const { appointmentDbMock } = await import('./appointment.pg.db-mock');
  return appointmentDbMock;
});
vi.mock('@domain/visit/operations/visit-session-archive.operations', () => ({
  scheduleSessionVisitArchiveBestEffort: vi.fn(),
}));
import { sendAppointmentReminders } from '@domain/appointment/appointment-reminder.sweep';
import { createAppointment_IO } from '@domain/appointment/operations/appointment-create.operation';
import {
  proposeAppointmentTime_IO,
  setAppointmentStatus_IO,
} from '@domain/appointment/operations/appointment-transition.operations';
import {
  appointmentUrl,
  DAY,
  errorOf,
  inDays,
  openAppointmentWorld,
  type Actor,
  type AppointmentWorld,
} from './appointment.pg.fixture';

describe.skipIf(!appointmentUrl)(
  'appointment revision fence on real PostgreSQL',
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
    const confirm = (a: Actor, id: string, revision: number) =>
      world.confirm(a, id, revision);

    describe('writes and time zones', () => {
      it('stores the instant as timestamptz: the offset in the request does not move it', async () => {
        const a = await actors();
        const startsAt = new Date(Date.now() + 5 * DAY);
        startsAt.setMilliseconds(0);
        // The same instant written as wall-clock time at +05:30.
        const offset = new Date(startsAt.getTime() + 330 * 60_000)
          .toISOString()
          .replace('Z', '+05:30');
        const created = await pending(a, offset);
        expect(new Date(created.starts_at).getTime()).toBe(startsAt.getTime());
        const [row] = await seeder.$queryRaw<{ epoch_ms: number }[]>`
        SELECT (extract(epoch from starts_at) * 1000)::float8 AS epoch_ms
          FROM "Appointment" WHERE id = ${created.id}`;
        expect(row?.epoch_ms).toBe(startsAt.getTime());
      });

      it('a CLIENT request is PENDING at revision 1; a paired STYLIST visit is CONFIRMED at once', async () => {
        const a = await actors();
        const request = await pending(a);
        expect(request).toMatchObject({ status: 'PENDING', revision: 1 });
        const visit = await createAppointment_IO({
          currentUser: a.stylist,
          counterpart_id: a.fixture.clientUserId,
          starts_at: inDays(4),
        });
        expect(visit.success).toBe(true);
        expect(
          await seeder.appointment.count({
            where: { stylist_account_id: a.fixture.stylistAccountId },
          })
        ).toBe(2);
        const rows = await seeder.appointment.findMany({
          where: { stylist_account_id: a.fixture.stylistAccountId },
          orderBy: { created_at: 'asc' },
        });
        expect(rows.map(row => row.status)).toEqual(['PENDING', 'CONFIRMED']);
      });
    });

    describe('the revision fence', () => {
      it('10 parallel CONFIRMs of one PENDING request: exactly one succeeds, nobody writes twice', async () => {
        const a = await actors();
        const apt = await pending(a);
        const results = await Promise.all(
          Array.from({ length: 10 }, () => confirm(a, apt.id, apt.revision))
        );
        expect(results.filter(r => r.success)).toHaveLength(1);
        // A loser re-reads under the pair lock. CONFIRM does not bump the revision, so the fence
        // (STALE) does not fire for it: the state machine refuses first (CONFIRMED cannot be
        // confirmed). Both are a 409 and neither writes.
        const losers = results.filter(r => !r.success).map(errorOf);
        expect(losers).toHaveLength(9);
        expect(
          losers.every(
            type =>
              type === 'APPOINTMENT_STALE' ||
              type === 'APPOINTMENT_TRANSITION_NOT_ALLOWED'
          )
        ).toBe(true);
        const row = await stored(apt.id);
        expect(row).toMatchObject({ status: 'CONFIRMED', revision: 1 });
        // The winner's transaction writes the bell and the mail intent, and the dedup keys (type,
        // appointment, revision) leave exactly one of each however many confirms raced.
        const bells = await seeder.notification.count({
          where: {
            user_id: a.fixture.clientUserId,
            type: 'APPOINTMENT_CONFIRMED',
          },
        });
        expect(bells).toBe(1);
        const mails = await seeder.emailLifecycleMessage.count({
          where: {
            outbox: true,
            userId: a.fixture.clientUserId,
            templateId: 'appointment-confirmed',
            occurrence: { startsWith: apt.id },
          },
        });
        expect(mails).toBe(1);
      }, 60_000);

      it('two parallel PROPOSE_TIMEs of the same revision by the stylist: one wins, the other is STALE, the client hears once', async () => {
        const a = await actors();
        const apt = await pending(a);
        const results = await Promise.all([
          proposeAppointmentTime_IO({
            currentUser: a.stylist,
            appointment_id: apt.id,
            revision: apt.revision,
            starts_at: inDays(6),
          }),
          proposeAppointmentTime_IO({
            currentUser: a.stylist,
            appointment_id: apt.id,
            revision: apt.revision,
            starts_at: inDays(7),
          }),
        ]);
        expect(results.filter(r => r.success)).toHaveLength(1);
        expect(results.filter(r => !r.success).map(errorOf)).toEqual([
          'APPOINTMENT_STALE',
        ]);
        // The stylist's calendar is authoritative: the request is booked at once, not left PENDING.
        expect(await stored(apt.id)).toMatchObject({
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
          revision: 2,
        });
        expect(
          await seeder.notification.count({
            where: {
              user_id: a.fixture.clientUserId,
              type: 'APPOINTMENT_RESCHEDULED',
            },
          })
        ).toBe(1);
        expect(
          await seeder.emailLifecycleMessage.count({
            where: {
              outbox: true,
              userId: a.fixture.clientUserId,
              templateId: 'appointment-rescheduled',
              occurrence: `${apt.id}:2`,
            },
          })
        ).toBe(1);
      }, 60_000);

      it('CONFIRM against the stylist PROPOSE_TIME on a request: a confirm of the old time never lands on the new one', async () => {
        const outcomes = new Set<string>();
        for (let round = 0; round < 12; round += 1) {
          const a = await actors();
          const apt = await pending(a);
          const newStart = inDays(9);
          const [confirmed, moved] = await Promise.all([
            confirm(a, apt.id, apt.revision),
            proposeAppointmentTime_IO({
              currentUser: a.stylist,
              appointment_id: apt.id,
              revision: apt.revision,
              starts_at: newStart,
            }),
          ]);
          const row = await stored(apt.id);
          // The move always succeeds (it is valid on PENDING and on CONFIRMED, revision 1), so the
          // row always ends CONFIRMED at the new time and revision 2, whichever call went first.
          expect(moved.success).toBe(true);
          expect(row).toMatchObject({ status: 'CONFIRMED', revision: 2 });
          expect(row.starts_at.toISOString()).toBe(newStart);
          // The confirm either ran first (success, then the move rescheduled it) or lost the fence.
          outcomes.add(
            confirmed.success ? 'confirm-first' : (errorOf(confirmed) ?? '')
          );
          if (!confirmed.success) {
            expect(errorOf(confirmed)).toBe('APPOINTMENT_STALE');
          }
        }
        expect([...outcomes].length).toBeGreaterThan(0);
      }, 120_000);

      it('stylist CANCEL against stylist PROPOSE_TIME on a CONFIRMED visit: exactly one lands, no lost update', async () => {
        const tally = { cancelled: 0, moved: 0 };
        for (let round = 0; round < 12; round += 1) {
          const a = await actors();
          const created = await createAppointment_IO({
            currentUser: a.stylist,
            counterpart_id: a.fixture.clientUserId,
            starts_at: inDays(4),
          });
          if (!created.success) {
            throw new Error(`setup create failed: ${created.error.type}`);
          }
          const apt = created.data.appointment;
          const newStart = inDays(9);
          const [cancelled, moved] = await Promise.all([
            setAppointmentStatus_IO({
              currentUser: a.stylist,
              appointment_id: apt.id,
              revision: apt.revision,
              action: 'CANCEL',
            }),
            proposeAppointmentTime_IO({
              currentUser: a.stylist,
              appointment_id: apt.id,
              revision: apt.revision,
              starts_at: newStart,
            }),
          ]);
          const row = await stored(apt.id);
          // Both are conditional on (status, revision): one commit invalidates the other's read.
          expect([cancelled, moved].filter(r => r.success)).toHaveLength(1);
          if (cancelled.success) {
            tally.cancelled += 1;
            expect(row).toMatchObject({
              status: 'CANCELLED',
              cancelled_by: 'STYLIST',
              revision: 1,
            });
            expect(errorOf(moved)).toMatch(
              /^APPOINTMENT_(STALE|TRANSITION_NOT_ALLOWED)$/
            );
          } else {
            tally.moved += 1;
            expect(row).toMatchObject({
              status: 'CONFIRMED',
              cancelled_by: null,
              revision: 2,
            });
            expect(row.starts_at.toISOString()).toBe(newStart);
            expect(errorOf(cancelled)).toBe('APPOINTMENT_STALE');
          }
        }
        expect(tally.cancelled + tally.moved).toBe(12);
      }, 120_000);

      it('the client withdrawing her request against the stylist CONFIRM: exactly one lands, the client never cancels a CONFIRMED row', async () => {
        const tally = { withdrawn: 0, confirmed: 0 };
        for (let round = 0; round < 15; round += 1) {
          const a = await actors();
          const apt = await pending(a);
          const [confirmed, withdrawn] = await Promise.all([
            confirm(a, apt.id, apt.revision),
            setAppointmentStatus_IO({
              currentUser: a.client,
              appointment_id: apt.id,
              revision: apt.revision,
              action: 'CANCEL',
            }),
          ]);
          const row = await stored(apt.id);
          expect([confirmed, withdrawn].filter(r => r.success)).toHaveLength(1);
          if (withdrawn.success) {
            // The withdrawal read PENDING and committed first.
            tally.withdrawn += 1;
            expect(row).toMatchObject({
              status: 'CANCELLED',
              cancelled_by: 'CLIENT',
            });
            expect(errorOf(confirmed)).toMatch(
              /^APPOINTMENT_(STALE|TRANSITION_NOT_ALLOWED)$/
            );
          } else {
            // The confirm committed first: the withdrawal is fenced out, or refused because a
            // CONFIRMED visit is the stylist's to cancel.
            tally.confirmed += 1;
            expect(errorOf(withdrawn)).toMatch(
              /^APPOINTMENT_(STALE|TRANSITION_NOT_ALLOWED)$/
            );
            expect(row).toMatchObject({
              status: 'CONFIRMED',
              cancelled_by: null,
            });
          }
          expect(row.revision).toBe(1);
        }
        expect(tally.withdrawn + tally.confirmed).toBe(15);
      }, 120_000);

      it('DECLINE against CONFIRM by the same stylist: one wins and the row is final or confirmed, not both', async () => {
        const a = await actors();
        const apt = await pending(a);
        const [declined, confirmed] = await Promise.all([
          setAppointmentStatus_IO({
            currentUser: a.stylist,
            appointment_id: apt.id,
            revision: apt.revision,
            action: 'DECLINE',
          }),
          confirm(a, apt.id, apt.revision),
        ]);
        expect([declined, confirmed].filter(r => r.success)).toHaveLength(1);
        const row = await stored(apt.id);
        expect(row.status).toBe(declined.success ? 'DECLINED' : 'CONFIRMED');
      }, 60_000);

      it('a stale revision writes nothing', async () => {
        const a = await actors();
        const apt = await pending(a);
        const result = await confirm(a, apt.id, apt.revision + 1);
        expect(errorOf(result)).toBe('APPOINTMENT_STALE');
        expect(await stored(apt.id)).toMatchObject({
          status: 'PENDING',
          revision: 1,
        });
      });
    });

    describe('the 24 h reminder', () => {
      it('two parallel sweeps remind a CONFIRMED visit once: one bell per side, one mail', async () => {
        const a = await actors();
        // Booked 30 h ahead: outside the window, so no reminder is marked at creation.
        const created = await createAppointment_IO({
          currentUser: a.stylist,
          counterpart_id: a.fixture.clientUserId,
          starts_at: new Date(Date.now() + 30 * 3_600_000).toISOString(),
        });
        expect(created.success).toBe(true);
        const id = created.success ? created.data.appointment.id : '';
        expect((await stored(id)).reminder_sent_at).toBeNull();

        // Ten hours later the visit is inside the 24 h window.
        const now = new Date(Date.now() + 10 * 3_600_000);
        const counts = await Promise.all([
          sendAppointmentReminders({ now }),
          sendAppointmentReminders({ now }),
        ]);
        expect(
          counts.reduce((sum, count) => sum + count, 0)
        ).toBeGreaterThanOrEqual(1);

        const bell = (userId: string) =>
          seeder.notification.count({
            where: { user_id: userId, type: 'APPOINTMENT_REMINDER' },
          });
        expect(await bell(a.fixture.clientUserId)).toBe(1);
        expect(await bell(a.fixture.stylistUserId)).toBe(1);
        const mails = await seeder.emailLifecycleMessage.findMany({
          where: {
            outbox: true,
            templateId: 'appointment-reminder',
            occurrence: { startsWith: id },
          },
          select: { userId: true },
        });
        // The mail goes to the client only; the stylist's calendar is her reminder.
        expect(mails).toEqual([{ userId: a.fixture.clientUserId }]);
        expect((await stored(id)).reminder_sent_at).not.toBeNull();
      }, 60_000);
    });
  }
);
