import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

/**
 * Derives the test configuration from the developer's own `.env`.
 *
 * The database name is swapped for a `_test` suffix while host, port and
 * credentials are inherited. That keeps the suite working on any machine — one
 * developer's Postgres on 5433 because something already owns 5432, CI's on the
 * default — without a second file to keep in sync.
 */

export function resolveTestDatabaseUrl(): string {
  loadDotenv({ path: resolve(process.cwd(), '.env'), quiet: true });

  const source = process.env['DATABASE_URL'];
  if (!source) {
    throw new Error('DATABASE_URL is not set. Copy apps/api/.env.example to apps/api/.env first.');
  }

  const url = new URL(source);
  const database = url.pathname.replace(/^\//, '') || 'sfs';
  if (database.endsWith('_test')) return url.toString();

  url.pathname = `/${database}_test`;
  return url.toString();
}

/** Connection string for the maintenance database, used to CREATE DATABASE. */
export function resolveAdminDatabaseUrl(): string {
  const url = new URL(resolveTestDatabaseUrl());
  url.pathname = '/postgres';
  url.search = '';
  return url.toString();
}

export function testDatabaseName(): string {
  return new URL(resolveTestDatabaseUrl()).pathname.replace(/^\//, '');
}

/**
 * Fixed configuration for the suite.
 *
 * Applied before any module reads `process.env`, so the validated config object
 * in `src/config/env.ts` sees these values rather than development ones.
 */
export function applyTestEnv(): void {
  process.env['NODE_ENV'] = 'test';
  process.env['DATABASE_URL'] = resolveTestDatabaseUrl();
  process.env['LOG_LEVEL'] = 'silent';
  process.env['WEB_APP_URL'] = 'http://localhost:3000';
  process.env['CORS_ORIGINS'] = 'http://localhost:3000';
  process.env['JWT_ACCESS_SECRET'] = 'test-secret-value-that-is-long-enough-abcdef';
  process.env['ACCESS_TOKEN_TTL_SECONDS'] = '900';
  process.env['REFRESH_TOKEN_TTL_DAYS'] = '30';
  process.env['COOKIE_SECURE'] = 'false';
  // Storage is the in-memory provider in tests; these satisfy config validation
  // and are never used to reach a network.
  process.env['S3_ENDPOINT'] = 'http://localhost:9000';
  process.env['S3_PUBLIC_ENDPOINT'] = 'http://localhost:9000';
  process.env['S3_REGION'] = 'us-east-1';
  process.env['S3_BUCKET'] = 'sfs-files-test';
  process.env['S3_ACCESS_KEY_ID'] = 'test-access-key';
  process.env['S3_SECRET_ACCESS_KEY'] = 'test-secret-key';
  process.env['S3_FORCE_PATH_STYLE'] = 'true';
  /**
   * Above the 100 MB the brief requires, so the suite can prove that size end
   * to end. Ordinary fixtures stay tiny; only the one test that exists to check
   * the requirement allocates anything large.
   */
  process.env['MAX_FILE_SIZE_BYTES'] = '134217728'; // 128 MiB
  // Small enough that the quota tests can reach it with modest files. The test
  // that uploads 100 MB raises the limit on its own user.
  process.env['DEFAULT_USER_QUOTA_BYTES'] = '20971520'; // 20 MiB
  process.env['UPLOAD_TICKET_TTL_SECONDS'] = '900';
  process.env['DOWNLOAD_URL_TTL_SECONDS'] = '60';
  process.env['ENABLE_MAINTENANCE_WORKER'] = 'false';

  /*
    Optional integrations are switched off explicitly, not left to whatever the
    developer's own `.env` happens to hold.

    `resolveTestDatabaseUrl` loads that file to find the database, which means a
    key pasted in for local work would otherwise leak into the suite: the mail
    transport would try to send, and the Google routes would mount on one
    machine and not on another. A test whose result depends on who is running it
    is not a test.

    Set to empty rather than deleted. `src/config/env.ts` loads the same `.env`
    when it is imported, and dotenv fills in keys that are absent — so deleting
    them here would hand them straight back. An empty value is a defined value,
    which dotenv leaves alone and the environment schema reads as "not set".
  */
  process.env['RESEND_API_KEY'] = '';
  process.env['GOOGLE_CLIENT_ID'] = '';
  process.env['GOOGLE_CLIENT_SECRET'] = '';
  process.env['GOOGLE_REDIRECT_URI'] = '';
}
