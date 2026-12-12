-- Visit appointments (zapisy na wizytę). Additive: one enum, one table, six NotificationType values.
-- The new NotificationType values are not used in this file (ADD VALUE cannot be used in the transaction that adds it).
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CONFIRMED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_DECLINED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_RESCHEDULED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CANCELLED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_REMINDER';

DO $$
BEGIN
  CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'DECLINED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "Appointment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "stylist_account_id" TEXT NOT NULL,
  "client_user_id" TEXT,
  "guest_name" VARCHAR(80),
  "starts_at" TIMESTAMPTZ(3) NOT NULL,
  "duration_minutes" INTEGER,
  "note" VARCHAR(300),
  "session_id" TEXT,
  "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
  "proposed_by" "AccountType" NOT NULL,
  "cancelled_by" "AccountType",
  "revision" INTEGER NOT NULL DEFAULT 1,
  "reminder_sent_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Appointment_stylist_account_id_fkey" FOREIGN KEY ("stylist_account_id")
    REFERENCES "StylistAccount"("account_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Appointment_client_user_id_fkey" FOREIGN KEY ("client_user_id")
    REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Appointment_session_id_fkey" FOREIGN KEY ("session_id")
    REFERENCES "SessionContainer"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- A guest appointment (no client_user_id) exists only when the stylist wrote it down: no connected
  -- client means nobody to propose or confirm. guest_name and session_id belong to the guest/pair side.
  CONSTRAINT "Appointment_guest_check" CHECK (
    "client_user_id" IS NOT NULL
    OR ("proposed_by" = 'STYLIST' AND "session_id" IS NULL)
  ),
  CONSTRAINT "Appointment_guest_name_check" CHECK ("guest_name" IS NULL OR "client_user_id" IS NULL)
);

CREATE INDEX IF NOT EXISTS "Appointment_stylist_account_id_starts_at_idx" ON "Appointment"("stylist_account_id", "starts_at");
CREATE INDEX IF NOT EXISTS "Appointment_client_user_id_starts_at_idx" ON "Appointment"("client_user_id", "starts_at");
CREATE INDEX IF NOT EXISTS "Appointment_status_starts_at_idx" ON "Appointment"("status", "starts_at");
CREATE INDEX IF NOT EXISTS "Appointment_session_id_idx" ON "Appointment"("session_id");
