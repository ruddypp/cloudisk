import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { applyTestEnv, resolveAdminDatabaseUrl, testDatabaseName } from './test-env.js';

/**
 * Prepares a dedicated test database, once per run.
 *
 * Running the suite against a real Postgres rather than a mock is deliberate:
 * the parts most worth testing here — keyset pagination, ownership predicates,
 * unique constraints, transactional token rotation — are precisely the parts a
 * mocked client would assert nothing about.
 */
export async function setup(): Promise<void> {
  applyTestEnv();

  const database = testDatabaseName();
  const admin = new PrismaClient({ datasources: { db: { url: resolveAdminDatabaseUrl() } } });

  try {
    // CREATE DATABASE cannot run inside a transaction, hence executeRawUnsafe.
    // The identifier is derived from configuration, not from user input.
    await admin.$executeRawUnsafe(`CREATE DATABASE "${database}"`);
  } catch (error) {
    // 42P04: database already exists — the normal case on a repeat run.
    if (!String(error).includes('42P04')) throw error;
  } finally {
    await admin.$disconnect();
  }

  // `migrate deploy` rather than `db push`: the suite then exercises exactly the
  // schema that production will receive, migrations included.
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    stdio: 'inherit',
    env: { ...process.env },
  });
}
