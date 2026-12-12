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
import {
  proposeAppointmentTime_IO,
  setAppointmentStatus_IO,
} from '@domain/appointment/operations/appointment-transition.operations';
import { revokePairingAccessCore_IO } from '@domain/pairing/operations/pairing-revoke-core.operations';
import { APPOINTMENT_CONFIG } from '@kernel/domain/appointment/appointment.config';
import {
  appointmentUrl,
  errorOf,
  inDays,
  openAppointmentWorld,
  type Actor,
  type AppointmentWorld,
} from './appointment.pg.fixture';

describe.skipIf(!appointmentUrl)(
  'appointment pair lock on real PostgreSQL',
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

    describe('the pair lock', () => {
      it('parallel requests of one pair never exceed the open-request cap', async () => {
        const a = await actors();
        const limit = APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR;
        const results = await Promise.all(
          Array.from({ length: limit + 5 }, (_, index) =>
            createAppointment_IO({
              currentUser: a.client,
              counterpart_id: a.fixture.stylistAccountId,
              starts_at: inDays(2 + index),
            })
          )
        );
        expect(results.filter(r => r.success)).toHaveLength(limit);
        expect(
          results
            .filter(r => !r.success)
            .every(r => errorOf(r) === 'APPOINTMENT_OPEN_LIMIT')
        ).toBe(true);
        expect(
          await seeder.appointment.count({
            where: { client_user_id: a.fixture.clientUserId },
          })
        ).toBe(limit);
      }, 60_000);

      it('parallel identical requests (a double tap) store one appointment and notify once', async () => {
        const a = await actors();
        const startsAt = inDays(9);
        const results = await Promise.all(
          Array.from({ length: 4 }, () =>
            createAppointment_IO({
              currentUser: a.client,
              counterpart_id: a.fixture.stylistAccountId,
              starts_at: startsAt,
            })
          )
        );
        expect(results.every(r => r.success)).toBe(true);
        const ids = new Set(
          results.map(r => (r.success ? r.data.appointment.id : null))
        );
        expect(ids.size).toBe(1);
        expect(
          results.filter(r => r.success && r.data.effects.length > 0)
        ).toHaveLength(1);
        expect(
          await seeder.appointment.count({
            where: { client_user_id: a.fixture.clientUserId },
          })
        ).toBe(1);
      }, 60_000);

      it('create against a pair revoke: no deadlock, and the row exists exactly when the create succeeded', async () => {
        const tally = { created: 0, refused: 0 };
        for (let round = 0; round < 12; round += 1) {
          const a = await actors();
          const [created, revoked] = await Promise.all([
            createAppointment_IO({
              currentUser: a.client,
              counterpart_id: a.fixture.stylistAccountId,
              starts_at: inDays(3),
            }),
            revokePairingAccessCore_IO({
              current_user_id: a.fixture.clientUserId,
              target_account_id: a.fixture.stylistAccountId,
            }),
          ]);
          // The create has no retry: a 40P01 would surface as DATABASE_ERROR here.
          expect(errorOf(created)).toBeOneOf([
            null,
            'CLIENT_UNAUTHORIZED_ACCESS',
          ]);
          expect(revoked.success).toBe(true);
          const rows = await seeder.appointment.count({
            where: { client_user_id: a.fixture.clientUserId },
          });
          expect(rows).toBe(created.success ? 1 : 0);
          if (created.success) {
            tally.created += 1;
          } else {
            tally.refused += 1;
          }
          const pair = await seeder.clientStylistPair.findUniqueOrThrow({
            where: { id: a.fixture.pairId },
          });
          expect(pair.status).not.toBe('ACTIVE');
        }
        expect(tally.created + tally.refused).toBe(12);
      }, 120_000);

      it('confirm and propose-time need the active pair; cancel and decline do not', async () => {
        // Two pairs: one pair holds at most MAX_OPEN_REQUESTS_PER_PAIR open requests.
        const a = await actors();
        const b = await actors();
        const toConfirm = await pending(a);
        const toMove = await pending(a, inDays(4));
        const toCancel = await pending(b, inDays(5));
        const toDecline = await pending(b, inDays(6));
        for (const side of [a, b]) {
          const revoked = await revokePairingAccessCore_IO({
            current_user_id: side.fixture.clientUserId,
            target_account_id: side.fixture.stylistAccountId,
          });
          expect(revoked.success).toBe(true);
        }

        expect(errorOf(await confirm(a, toConfirm.id, 1))).toBe(
          'CLIENT_UNAUTHORIZED_ACCESS'
        );
        expect(
          errorOf(
            await proposeAppointmentTime_IO({
              currentUser: a.stylist,
              appointment_id: toMove.id,
              revision: 1,
              starts_at: inDays(8),
            })
          )
        ).toBe('CLIENT_UNAUTHORIZED_ACCESS');
        // The client withdrawing her own request is not a visit action: no pair needed.
        expect(
          (
            await setAppointmentStatus_IO({
              currentUser: b.client,
              appointment_id: toCancel.id,
              revision: 1,
              action: 'CANCEL',
            })
          ).success
        ).toBe(true);
        expect(
          (
            await setAppointmentStatus_IO({
              currentUser: b.stylist,
              appointment_id: toDecline.id,
              revision: 1,
              action: 'DECLINE',
            })
          ).success
        ).toBe(true);

        expect(await stored(toConfirm.id)).toMatchObject({ status: 'PENDING' });
        expect(await stored(toMove.id)).toMatchObject({
          status: 'PENDING',
          revision: 1,
        });
        expect(await stored(toCancel.id)).toMatchObject({
          status: 'CANCELLED',
        });
        expect(await stored(toDecline.id)).toMatchObject({
          status: 'DECLINED',
        });
      }, 60_000);

      it('a deactivated stylist takes no request and confirms or moves nothing', async () => {
        const a = await actors();
        const open = await pending(a);
        await seeder.user.update({
          where: { id: a.fixture.stylistUserId },
          data: { is_active: false },
        });
        expect(
          errorOf(
            await createAppointment_IO({
              currentUser: a.client,
              counterpart_id: a.fixture.stylistAccountId,
              starts_at: inDays(5),
            })
          )
        ).toBe('CLIENT_UNAUTHORIZED_ACCESS');
        expect(errorOf(await confirm(a, open.id, 1))).toBe(
          'CLIENT_UNAUTHORIZED_ACCESS'
        );
        expect(
          errorOf(
            await proposeAppointmentTime_IO({
              currentUser: a.stylist,
              appointment_id: open.id,
              revision: 1,
              starts_at: inDays(8),
            })
          )
        ).toBe('CLIENT_UNAUTHORIZED_ACCESS');
        expect(await stored(open.id)).toMatchObject({
          status: 'PENDING',
          revision: 1,
        });
        expect(
          await seeder.appointment.count({
            where: { client_user_id: a.fixture.clientUserId },
          })
        ).toBe(1);
      }, 60_000);

      it('the open-request cap belongs to create: with the pair at the cap the stylist still books another time, and the client cannot propose one', async () => {
        const a = await actors();
        const open = [];
        for (
          let index = 0;
          index < APPOINTMENT_CONFIG.MAX_OPEN_REQUESTS_PER_PAIR;
          index += 1
        ) {
          open.push(await pending(a, inDays(2 + index)));
        }
        const target = open[0];
        if (!target) {
          throw new Error('setup: no open request');
        }
        expect(
          errorOf(
            await proposeAppointmentTime_IO({
              currentUser: a.client,
              appointment_id: target.id,
              revision: 1,
              starts_at: inDays(11),
            })
          )
        ).toBe('APPOINTMENT_TRANSITION_NOT_ALLOWED');
        expect(await stored(target.id)).toMatchObject({
          status: 'PENDING',
          revision: 1,
        });
        const byStylist = await proposeAppointmentTime_IO({
          currentUser: a.stylist,
          appointment_id: target.id,
          revision: 1,
          starts_at: inDays(11),
        });
        expect(byStylist.success).toBe(true);
        expect(await stored(target.id)).toMatchObject({
          status: 'CONFIRMED',
          proposed_by: 'STYLIST',
          revision: 2,
        });
      }, 60_000);
    });
  }
);
