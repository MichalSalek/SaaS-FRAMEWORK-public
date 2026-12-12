import { RollbackSignal } from '@app/db/rollback-signal';
import { VALIDATION_MESSAGES } from '@kernel/domain/i18n/validation.i18n';
import type {
  AccountNotFoundError,
  SerializationConflictError,
  ValidationError,
} from '@kernel/application/common-errors.types';

/**
 * Rollback signals of the stylist-profile transaction, caught by reason in the outer catch.
 * ACCOUNT_NOT_FOUND replaces a faked P2025: the row vanished between the locked read and the write.
 */
export class StylistProfileRollback extends RollbackSignal<
  'ADDRESS_CITY' | 'ADDRESS_STALE' | 'ACCOUNT_NOT_FOUND'
> {}

/** The operation error each rollback reason is reported as. */
export const stylistProfileRollbackError = (
  { reason }: StylistProfileRollback,
  accountId: string
): SerializationConflictError | ValidationError | AccountNotFoundError => {
  switch (reason) {
    case 'ADDRESS_STALE':
      return { type: 'SERIALIZATION_CONFLICT' };
    case 'ADDRESS_CITY':
      return {
        type: 'VALIDATION_ERROR',
        field: 'location',
        message: VALIDATION_MESSAGES.location.cityRequired,
      };
    case 'ACCOUNT_NOT_FOUND':
      return { type: 'ACCOUNT_NOT_FOUND', accountId };
  }
};
