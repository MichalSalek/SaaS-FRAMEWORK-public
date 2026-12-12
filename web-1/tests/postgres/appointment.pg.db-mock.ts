/**
 * The DB_CLIENT stand-in of the appointment suites. Several Prisma clients, each with its own pool,
 * stand in for several web-1 processes: every `DB_CLIENT.use` access takes the next one, so racing
 * transactions really sit on different connections. Kept free of operation imports so a
 * `vi.mock('@app/db/db.client', ...)` factory can load it without a cycle.
 */
import type { PrismaClient } from '../../src/prisma/js-client';

export const appointmentDbHolder = { clients: [] as PrismaClient[], next: 0 };

export const appointmentDbMock = {
  DB_CLIENT: {
    get use(): PrismaClient {
      const count = appointmentDbHolder.clients.length;
      if (count === 0) {
        throw new Error('No test DB');
      }
      appointmentDbHolder.next = (appointmentDbHolder.next + 1) % count;
      const client = appointmentDbHolder.clients[appointmentDbHolder.next];
      if (!client) {
        throw new Error('No test DB');
      }
      return client;
    },
  },
};
