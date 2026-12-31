CREATE TABLE "inferrun_archives" (
  "owner_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sha256" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "code" INTEGER NOT NULL,
  "points" INTEGER NOT NULL,
  "content" BYTEA NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("owner_id", "sha256")
);
CREATE INDEX "inferrun_archives_owner_id_created_at_idx" ON "inferrun_archives"("owner_id", "created_at");
