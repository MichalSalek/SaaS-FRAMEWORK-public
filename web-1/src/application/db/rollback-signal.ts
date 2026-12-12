/**
 * Base class of the errors an operation throws on purpose to roll its own `$transaction` back.
 *
 * DECISION: a rollback is an expected control-flow outcome (a lost race, a stale snapshot, a
 * refused write), not a database fault. It used to travel as `new Error('SOME_SENTINEL')` compared
 * by `error.message`, or as a faked Prisma error (`Object.assign(new Error(..), { code: 'P2002' })`)
 * that the catch site could not tell from a real constraint violation. A subclass per site, caught
 * with `instanceof`, keeps the signal typed: `reason` is a literal-union discriminant the catch
 * site switches on, and a renamed message can no longer silently stop matching.
 *
 * `instanceof` is safe (unlike Prisma errors, see `prisma-error.ts`): thrown and caught in one
 * module graph. Usage: subclass per operation, throw inside the transaction callback, switch on
 * `error.reason` after an `instanceof` check in the outer catch.
 */
export class RollbackSignal<TReason extends string = string> extends Error {
  readonly reason: TReason;

  constructor(reason: TReason, message: string = reason) {
    super(message);
    this.name = 'RollbackSignal';
    this.reason = reason;
  }
}
