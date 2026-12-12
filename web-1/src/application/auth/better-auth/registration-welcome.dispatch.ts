import { DB_CLIENT } from '@app/db/db.client';
import { kickEmailOutbox } from '@app/email-handler/outbox/email-outbox';
import { REGISTRATION_WELCOME_RULE } from '@app/email-handler/outbox/email-outbox.policy';

/** A lost kick costs latency only; the committed intent is recovered by the outbox job. */
export const kickRegistrationWelcome = async (
  userId: string
): Promise<void> => {
  const intent = await DB_CLIENT.use.emailLifecycleMessage.findFirst({
    where: {
      userId,
      ruleId: REGISTRATION_WELCOME_RULE,
      occurrence: 'registration',
      outbox: true,
    },
    select: { id: true },
  });
  if (intent) {
    await kickEmailOutbox([intent.id])();
  }
};
