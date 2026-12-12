-- CHECK ... IN (...) on the free-text status columns of the queue / state-machine tables. The
-- sweeps select rows by exact status literals (`status = 'PENDING'`, `status = 'reserved'`,
-- `status = 'active'`), so a typo or a new value that no sweep knows writes a row nobody ever
-- picks up. Prisma keeps these columns as String (a native enum would need a type migration of
-- every writer), cannot express CHECK constraints and `migrate diff` ignores them: this migration
-- is their only source; verify-db-invariants.ts checks they exist, match and are VALIDATED.
--
-- Value sets (derived from every write site):
--   SessionActivityOutbox.status     PENDING (default), SENDING, DELIVERED, SUPPRESSED, FAILED
--   FreeEmailEnrollment.status       active (default), finished
--   EmailLifecycleMessage.status     reserved (default), sending, accepted, rejected, unknown, suppressed
--   EmailLifecycleMessage.deliveryStatus (nullable)  delivered, delayed, bounced, complained
--   EmailLifecycleCampaign.mode      OFF (default), PREVIEW, ON
--   Announcement.type                info (default), warning, critical
--
-- DECISION: added NOT VALID here and validated in the next migration (same split and same lock
-- reasoning as 20261023100000). Postgres has no ADD CONSTRAINT IF NOT EXISTS for CHECK, so each
-- one is looked up in pg_constraint by name on its table. Same name and same definition (a
-- re-run, a database that was fixed by hand): left untouched. Same name, different definition:
-- the deploy STOPS, because skipping it would leave a constraint that does not enforce the set
-- under the right name; drop or rename it by hand. Definitions are compared normalised (no
-- whitespace, parentheses, quotes, `::type` casts, case, trailing NOT VALID), exactly like
-- verify-db-invariants.ts. A NULL passes a CHECK, so the nullable deliveryStatus needs no
-- IS NULL branch.
DO $$
DECLARE
  c RECORD;
  existing TEXT;
  in_list TEXT;
  expected TEXT;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('SessionActivityOutbox', 'SessionActivityOutbox_status_check', 'status',
        ARRAY['PENDING', 'SENDING', 'DELIVERED', 'SUPPRESSED', 'FAILED']),
      ('FreeEmailEnrollment', 'FreeEmailEnrollment_status_check', 'status',
        ARRAY['active', 'finished']),
      ('EmailLifecycleMessage', 'EmailLifecycleMessage_status_check', 'status',
        ARRAY['reserved', 'sending', 'accepted', 'rejected', 'unknown', 'suppressed']),
      ('EmailLifecycleMessage', 'EmailLifecycleMessage_deliveryStatus_check', 'deliveryStatus',
        ARRAY['delivered', 'delayed', 'bounced', 'complained']),
      ('EmailLifecycleCampaign', 'EmailLifecycleCampaign_mode_check', 'mode',
        ARRAY['OFF', 'PREVIEW', 'ON']),
      ('Announcement', 'Announcement_type_check', 'type',
        ARRAY['info', 'warning', 'critical'])
    ) AS v(tablename, conname, colname, vals)
  LOOP
    SELECT string_agg(quote_literal(x), ', ' ORDER BY n) INTO in_list
    FROM unnest(c.vals) WITH ORDINALITY AS u(x, n);
    expected := lower('check' || c.colname || '=anyarray[' || replace(in_list, ' ', '') || ']');

    SELECT pg_get_constraintdef(oid) INTO existing
    FROM pg_constraint
    WHERE conname = c.conname AND conrelid = format('%I', c.tablename)::regclass;

    IF existing IS NULL THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I IN (%s)) NOT VALID',
        c.tablename, c.conname, c.colname, in_list
      );
    ELSIF lower(regexp_replace(regexp_replace(regexp_replace(existing, '\s+NOT VALID\s*$', '', 'i'), '::[A-Za-z_]+(\[\])?', '', 'g'), '[\s()"]', '', 'g'))
          <> expected THEN
      RAISE EXCEPTION 'Constraint % exists with a different definition: %. Drop or rename it, then deploy again.',
        c.conname, existing;
    END IF;
  END LOOP;
END $$;
