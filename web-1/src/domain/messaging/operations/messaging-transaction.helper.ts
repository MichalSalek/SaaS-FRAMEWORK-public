import { withWriteTx, type WriteTxOptions } from '@app/db/with-write-tx';
import type { Prisma } from '../../../prisma/js-client';

// The salon's first-message transaction owns contact creation and the message;
// ordinary messages run in their own transaction (READ COMMITTED with row locks, see sendMessage_IO).
// DECISION: the independent transaction goes through withWriteTx, so a deadlock (40P01) is retried
// here (`maxAttempts`, default 3) and the action stays database-only. A caller-owned `tx` is never
// retried here: its owner retries the whole transaction.
export async function runMessagingTransaction_IO<T>(
  tx: Prisma.TransactionClient | undefined,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
  options: Pick<WriteTxOptions, 'maxAttempts'> = {}
): Promise<T> {
  return tx ? action(tx) : withWriteTx(action, options);
}
