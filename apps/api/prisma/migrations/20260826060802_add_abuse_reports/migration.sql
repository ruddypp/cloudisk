-- CreateEnum
CREATE TYPE "abuse_reason" AS ENUM ('COPYRIGHT', 'ILLEGAL', 'MALWARE', 'PERSONAL_DATA', 'OTHER');

-- CreateTable
CREATE TABLE "abuse_reports" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "reason" "abuse_reason" NOT NULL,
    "details" VARCHAR(2000),
    "contact_email" VARCHAR(254),
    "ip_address" VARCHAR(45),
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abuse_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "abuse_reports_file_id_idx" ON "abuse_reports"("file_id");

-- CreateIndex
CREATE INDEX "abuse_reports_reviewed_at_created_at_idx" ON "abuse_reports"("reviewed_at", "created_at");

-- AddForeignKey
ALTER TABLE "abuse_reports" ADD CONSTRAINT "abuse_reports_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;
