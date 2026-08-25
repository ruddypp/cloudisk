import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { disconnectPrisma, prisma } from './lib/prisma.js';
import { MaintenanceWorker } from './jobs/maintenance.js';

/**
 * Process lifecycle: bind a port, run background work, and shut down cleanly.
 */

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV },
    `API listening on http://localhost:${env.PORT}`,
  );
});

/**
 * Slowloris protection. Without these, a client can hold a connection open by
 * sending a request one byte at a time and occupy a socket indefinitely.
 */
server.headersTimeout = 20_000;
server.requestTimeout = 60_000;
server.keepAliveTimeout = 65_000;

const maintenance = new MaintenanceWorker(prisma);
if (env.ENABLE_MAINTENANCE_WORKER) {
  maintenance.start();
}

let shuttingDown = false;

/**
 * Graceful shutdown.
 *
 * On SIGTERM the process stops accepting new connections but lets in-flight
 * requests finish, then closes the database pool. Exiting immediately would cut
 * off responses mid-flight during every deploy. The timer is the backstop for a
 * connection that never drains.
 */
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');

  maintenance.stop();

  const forceExit = setTimeout(() => {
    logger.error('Shutdown timed out; exiting forcefully');
    process.exit(1);
  }, 15_000);
  forceExit.unref();

  await new Promise<void>((resolve) => server.close(() => resolve()));
  await disconnectPrisma();

  clearTimeout(forceExit);
  logger.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

/**
 * An unhandled rejection or an uncaught exception leaves the process in an
 * unknown state. It is logged and the process ends: a supervisor restarting a
 * clean instance is safer than continuing with corrupted state.
 */
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection');
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  void shutdown('uncaughtException');
});
