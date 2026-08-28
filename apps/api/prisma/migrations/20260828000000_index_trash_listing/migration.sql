-- CreateIndex
CREATE INDEX "files_owner_id_deleted_at_idx" ON "files"("owner_id", "deleted_at" DESC);

