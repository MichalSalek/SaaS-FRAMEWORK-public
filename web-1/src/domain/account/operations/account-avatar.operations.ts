import { DB_CLIENT } from '@app/db/db.client';
import { databaseFailure } from '@app/errors/error-result.helpers';
import { userSetAvatar_IO } from '@domain/user/operations/user-avatar.operations';
import type { IDType } from '@kernel/application/application.types';
import { failure } from '@kernel/application/result.types';

/**
 * DECISION: the legacy stylist write remains a compatibility adapter, with account_id supplied
 * from the session at the handler boundary. It delegates the single person write and mirror.
 * The public cover is independent and is not uploaded by this command.
 */
export const accountSetAvatar_IO = async ({
  account_id,
  avatar_url,
}: {
  account_id: IDType;
  avatar_url: string | null;
}) => {
  const accountId = String(account_id);
  try {
    const account = await DB_CLIENT.use.stylistAccount.findUnique({
      where: { account_id: accountId },
      select: { created_by_user_id: true },
    });
    if (!account) {
      return failure({ type: 'ACCOUNT_NOT_FOUND' as const, accountId });
    }
    const result = await userSetAvatar_IO({
      userId: account.created_by_user_id,
      avatar_url,
    });
    if (!result.success) {
      return result;
    }
    return {
      success: true as const,
      data: { account_id: accountId, avatar_url: result.data.avatar_url },
    };
  } catch (error) {
    return databaseFailure('accountSetAvatar_IO', error);
  }
};
