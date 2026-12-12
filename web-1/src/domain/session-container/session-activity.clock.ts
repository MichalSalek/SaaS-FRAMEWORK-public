import type { Prisma } from '../../prisma/js-client';
import { lockConversation } from '@app/db/lock-rows';

/** The next activity moment of a conversation whose row the caller holds locked. */
export const conversationActivityAfter = (lastMessageAt: Date | null): Date =>
  new Date(Math.max(Date.now(), (lastMessageAt?.getTime() ?? 0) + 1));

/** Millisecond precision matches the wire cursor and PostgreSQL timestamp(3). */
export const nextConversationActivity = async (
  tx: Prisma.TransactionClient,
  pairId: string
): Promise<Date> => {
  const pair = await lockConversation(tx, pairId);
  if (!pair) {
    throw new Error('Conversation no longer available');
  }
  return conversationActivityAfter(pair.last_message_at);
};
