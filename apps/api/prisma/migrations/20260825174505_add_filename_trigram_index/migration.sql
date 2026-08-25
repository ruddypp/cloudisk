-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateIndex
CREATE INDEX "files_original_name_idx" ON "files" USING GIN ("original_name" gin_trgm_ops);
