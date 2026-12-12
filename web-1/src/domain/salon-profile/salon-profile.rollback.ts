import { RollbackSignal } from '@app/db/rollback-signal';
import { VALIDATION_MESSAGES } from '@kernel/domain/i18n/validation.i18n';
import type {
  AccountNotFoundError,
  SerializationConflictError,
  ValidationError,
} from '@kernel/application/common-errors.types';

/**
 * Rollback signals of the salon-profile update transaction, caught by reason in
 * updateSalonProfile_IO. Shared by the operation and the pin helper that throws PIN_OWNERSHIP.
 */
export class SalonProfileRollback extends RollbackSignal<
  | 'OWNER_PLAN'
  | 'ADDRESS_CITY'
  | 'ADDRESS_STALE'
  | 'PIN_LIMIT'
  | 'PIN_OWNERSHIP'
> {}

/** The operation error each rollback reason is reported as. */
export const salonProfileRollbackError = (
  { reason }: SalonProfileRollback,
  accountId: string
): SerializationConflictError | ValidationError | AccountNotFoundError => {
  switch (reason) {
    case 'ADDRESS_STALE':
      return { type: 'SERIALIZATION_CONFLICT' };
    case 'ADDRESS_CITY':
      return {
        type: 'VALIDATION_ERROR',
        field: 'address_city',
        message: VALIDATION_MESSAGES.location.cityRequired,
      };
    case 'OWNER_PLAN':
      return { type: 'ACCOUNT_NOT_FOUND', accountId };
    case 'PIN_LIMIT':
      return {
        type: 'VALIDATION_ERROR',
        field: 'pinned_record_ids',
        message: 'Plan pin limit exceeded',
      };
    case 'PIN_OWNERSHIP':
      return {
        type: 'VALIDATION_ERROR',
        field: 'pinned_record_ids',
        message: 'Select works from contributing salon members',
      };
  }
};
