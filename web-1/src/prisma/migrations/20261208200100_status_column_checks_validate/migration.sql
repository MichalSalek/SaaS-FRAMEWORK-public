-- Validates the status CHECKs added NOT VALID by the previous migration. Separate file on
-- purpose: each DO block is one statement and therefore one transaction, so the scan here never
-- runs under the ACCESS EXCLUSIVE lock of ADD CONSTRAINT (see 20261023100100).
--
-- Already validated constraints are skipped. A row with a status outside the set makes VALIDATE
-- fail and the deploy stop (exit 30 in migrate-deploy.sh). Such a row is a row no sweep picks up,
-- so fix it by hand to the value its writer meant, for example:
--   SELECT status, count(*) FROM "SessionActivityOutbox" GROUP BY 1;
--   SELECT status, count(*) FROM "EmailLifecycleMessage" GROUP BY 1;
-- then `prisma migrate resolve --rolled-back 20261208200100_status_column_checks_validate` and
-- deploy again. The constraint stays NOT VALID meanwhile and still rejects new bad writes.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT v.tablename, v.conname
    FROM (VALUES
      ('SessionActivityOutbox', 'SessionActivityOutbox_status_check'),
      ('FreeEmailEnrollment', 'FreeEmailEnrollment_status_check'),
      ('EmailLifecycleMessage', 'EmailLifecycleMessage_status_check'),
      ('EmailLifecycleMessage', 'EmailLifecycleMessage_deliveryStatus_check'),
      ('EmailLifecycleCampaign', 'EmailLifecycleCampaign_mode_check'),
      ('Announcement', 'Announcement_type_check')
    ) AS v(tablename, conname)
    JOIN pg_constraint con
      ON con.conname = v.conname
     AND con.conrelid = format('%I', v.tablename)::regclass
     AND con.contype = 'c'
     AND NOT con.convalidated
  LOOP
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', c.tablename, c.conname);
  END LOOP;
END $$;
