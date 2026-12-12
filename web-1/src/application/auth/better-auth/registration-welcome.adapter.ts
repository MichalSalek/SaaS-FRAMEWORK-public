import type { DBAdapter, DBAdapterInstance } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APP_EVENTS } from '@kernel/domain/events/app-events.const';
import { APIError } from 'better-auth/api';
import { DB_CLIENT } from '@app/db/db.client';
import { isP2002 } from '@app/db/prisma-error';
import { REGISTRATION_WELCOME_RULE } from '@app/email-handler/outbox/email-outbox.policy';
import { enqueueEmailOutboxTx } from '@app/email-handler/outbox/email-outbox.writes';

/**
 * Better Auth's create.after is after commit, so writing an intent there leaves a crash gap.
 * Keep its existing non-transactional adapter behavior for other operations, but commit user
 * creation and the welcome intent together. The existing unique key is scoped to this user.
 */
export const registrationWelcomeAdapter: DBAdapterInstance = options => {
  const base = prismaAdapter(DB_CLIENT.use, { provider: 'postgresql' })(
    options
  );
  const create: DBAdapter['create'] = async args => {
    if (args.model !== 'user') {
      return base.create(args);
    }
    return DB_CLIENT.use
      .$transaction(async tx => {
        const transactional = prismaAdapter(tx, { provider: 'postgresql' })(
          options
        );
        const user = await transactional.create<
          Record<string, unknown>,
          Record<string, unknown>
        >(args);
        if (
          typeof user.id !== 'string' ||
          !user.id ||
          typeof user.email !== 'string' ||
          !user.email
        ) {
          throw new Error(
            'Created registration user must include an id and email'
          );
        }
        await enqueueEmailOutboxTx(tx, {
          userId: user.id,
          accountId: `registration-user:${user.id}`,
          ruleId: REGISTRATION_WELCOME_RULE,
          templateId: 'welcome',
          occurrence: 'registration',
          subjectKey: 'email.welcome.subject',
          infoEvent: APP_EVENTS.INFO.EMAIL.EMAIL_WELCOME_SENT,
          vars: {},
        });
        return user as never;
      })
      .catch((error: unknown) => {
        // DECISION: a unique conflict here is a second first sign-in of the same address that
        // passed Better Auth's "no such user" read at the same moment (two links, or a link and
        // Google). The other one created the account. The magic-link verify re-throws anything
        // that is not a coded APIError as a 500; a coded one becomes its redirect back to the
        // login page, where the person signs in to the account that now exists.
        // Test: tests/postgres/registration-welcome.test.ts
        if (isP2002(error)) {
          throw new APIError('UNPROCESSABLE_ENTITY', {
            code: 'USER_ALREADY_EXISTS',
            message: 'User already exists',
          });
        }
        throw error;
      });
  };
  // The upstream adapter currently has transaction:false and calls its callback with itself.
  // Preserve that behavior while keeping this wrapper visible inside Better Auth transactions.
  const adapter: DBAdapter = {
    ...base,
    create,
    transaction: async fn => fn(adapter),
  };
  return adapter;
};
