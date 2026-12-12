-- The client's own photos in an inspiration session. Additive: one table, no change to existing rows.
-- Written idempotently: `migrate deploy` sends each statement separately (not atomic).
CREATE TABLE IF NOT EXISTS "SessionContainerUpload" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "uploaded_by_user_id" TEXT NOT NULL,
    "asset_url" VARCHAR(500) NOT NULL,
    "public_id" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionContainerUpload_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SessionContainerUpload_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "SessionContainer"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SessionContainerUpload_session_id_idx" ON "SessionContainerUpload"("session_id");

CREATE INDEX IF NOT EXISTS "SessionContainerUpload_public_id_idx" ON "SessionContainerUpload"("public_id");
