-- New photos in the stylist's gallery announced in each active conversation (owner 2026-12-09):
-- one "gallery update" per stylist per calendar day collects that day's photos; every paired client
-- gets one system message (kind GALLERY_UPDATE) and one notification for it. Additive only.
-- Written idempotently: `migrate deploy` sends each statement separately (not atomic).
-- The new enum value is not used in this file (ADD VALUE cannot be used in the transaction that adds it).
ALTER TYPE "SessionActivityKind" ADD VALUE IF NOT EXISTS 'GALLERY_UPDATE';

CREATE TABLE IF NOT EXISTS "GalleryUpdate" (
    "id" TEXT NOT NULL,
    "stylist_account_id" TEXT NOT NULL,
    "day_key" VARCHAR(10) NOT NULL,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fanout_cursor" TEXT,
    "fanout_completed_at" TIMESTAMP(3),

    CONSTRAINT "GalleryUpdate_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GalleryUpdate_stylist_account_id_fkey" FOREIGN KEY ("stylist_account_id") REFERENCES "StylistAccount"("account_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "GalleryUpdate_stylist_account_id_day_key_key" ON "GalleryUpdate"("stylist_account_id", "day_key");

CREATE INDEX IF NOT EXISTS "GalleryUpdate_fanout_completed_at_opened_at_idx" ON "GalleryUpdate"("fanout_completed_at", "opened_at");

CREATE TABLE IF NOT EXISTS "GalleryUpdatePhoto" (
    "gallery_update_id" TEXT NOT NULL,
    "gallery_record_id" TEXT NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GalleryUpdatePhoto_pkey" PRIMARY KEY ("gallery_update_id", "gallery_record_id"),
    CONSTRAINT "GalleryUpdatePhoto_gallery_update_id_fkey" FOREIGN KEY ("gallery_update_id") REFERENCES "GalleryUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GalleryUpdatePhoto_gallery_record_id_fkey" FOREIGN KEY ("gallery_record_id") REFERENCES "GalleryRecord"("gallery_record_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "GalleryUpdatePhoto_gallery_record_id_key" ON "GalleryUpdatePhoto"("gallery_record_id");

ALTER TABLE "StylistClientMessage" ADD COLUMN IF NOT EXISTS "gallery_update_id" TEXT;

ALTER TABLE "SessionActivityOutbox" ADD COLUMN IF NOT EXISTS "gallery_update_id" TEXT;

ALTER TABLE "SessionActivityOutbox" ALTER COLUMN "session_id" DROP NOT NULL;
