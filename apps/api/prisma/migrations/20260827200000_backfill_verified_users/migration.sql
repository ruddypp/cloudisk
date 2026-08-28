-- Accounts that predate email verification have already been in use, so they
-- are grandfathered in rather than locked out of their own files.
--
-- Its own migration rather than an edit to the one that added the column: that
-- one had already been applied, and changing an applied migration changes its
-- checksum, which Prisma correctly refuses to accept. No-op on a fresh
-- database, where no such rows exist.
UPDATE "users" SET "email_verified_at" = now() WHERE "email_verified_at" IS NULL;
