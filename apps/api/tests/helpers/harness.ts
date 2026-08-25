import type { Express } from 'express';
import supertest, { type Agent } from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';
import { InMemoryStorageProvider } from '../../src/lib/storage/memory.provider.js';
import { setStorage } from '../../src/lib/storage/index.js';

/**
 * One place that assembles the real application for tests.
 *
 * The only substitution is the storage provider. Routing, validation,
 * middleware, authorisation, the database and its migrations are all the
 * production ones — a test that passes here has exercised the same code path a
 * request will take.
 */

export const storage = new InMemoryStorageProvider();

let app: Express | null = null;

export function getTestApp(): Express {
  if (!app) {
    // Installed before the app is built: routers construct their services at
    // creation time and capture whichever provider is current.
    setStorage(storage);
    app = createApp();
  }
  return app;
}

export function client(): Agent {
  return supertest.agent(getTestApp());
}

/**
 * Empties the database between tests.
 *
 * TRUNCATE ... CASCADE rather than deleting per table: it is a single statement,
 * it resets in one pass regardless of foreign keys, and it cannot leave rows
 * behind because a table was added and nobody updated the cleanup list.
 */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "files", "sessions", "users" CASCADE');
  storage.reset();
}

export async function closeDatabase(): Promise<void> {
  await prisma.$disconnect();
}
