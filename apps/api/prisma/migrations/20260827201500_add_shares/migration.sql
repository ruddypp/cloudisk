-- CreateEnum
CREATE TYPE "share_role" AS ENUM ('VIEW', 'EDIT');

-- CreateTable
CREATE TABLE "shares" (
    "id" UUID NOT NULL,
    "token" VARCHAR(64) NOT NULL,
    "owner_id" UUID NOT NULL,
    "file_id" UUID,
    "folder_id" UUID,
    "role" "share_role" NOT NULL DEFAULT 'VIEW',
    "expires_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shares_token_key" ON "shares"("token");

-- CreateIndex
CREATE INDEX "shares_owner_id_idx" ON "shares"("owner_id");

-- CreateIndex
CREATE INDEX "shares_file_id_idx" ON "shares"("file_id");

-- CreateIndex
CREATE INDEX "shares_folder_id_idx" ON "shares"("folder_id");

-- AddForeignKey
ALTER TABLE "shares" ADD CONSTRAINT "shares_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shares" ADD CONSTRAINT "shares_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shares" ADD CONSTRAINT "shares_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A share points at exactly one thing. A row with both or neither is one that
-- no code path knows how to answer, so the database refuses to hold it.
ALTER TABLE "shares" ADD CONSTRAINT "shares_one_target"
  CHECK (("file_id" IS NULL) <> ("folder_id" IS NULL));

-- Carry every live public link across, so no URL that has already been sent to
-- someone stops working. They become VIEW shares, which is exactly what they
-- were: a link that could open and download one file.
INSERT INTO "shares" ("id", "token", "owner_id", "file_id", "role", "created_at", "updated_at")
SELECT gen_random_uuid(), "share_token", "owner_id", "id", 'VIEW', "created_at", now()
FROM "files"
WHERE "share_token" IS NOT NULL
  AND "visibility" = 'PUBLIC'
  AND "deleted_at" IS NULL;

-- Only now, once the tokens have somewhere else to live.
DROP INDEX "files_share_token_key";
ALTER TABLE "files" DROP COLUMN "share_token";
