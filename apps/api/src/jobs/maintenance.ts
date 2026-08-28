import type { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { getStorage } from '../lib/storage/index.js';
import type { StorageProvider } from '../lib/storage/types.js';
import { FilesRepository } from '../modules/files/files.repository.js';

/**
 * Periodic cleanup of state that no request path is responsible for.
 *
 * Three things accumulate on their own: reservations for uploads the user
 * abandoned, objects belonging to files that were soft-deleted, and refresh
 * tokens that have expired. Deleting objects inline during a request would make
 * a delete depend on a third-party network call — this way a delete is a single
 * database write and the slow part happens out of band, with retries.
 */

/** Bounded per pass so one sweep cannot monopolise the process or the pool. */
const BATCH_SIZE = 100;

export class MaintenanceWorker {
  private readonly repository: FilesRepository;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: PrismaClient,
    private readonly storage: StorageProvider = getStorage(),
  ) {
    this.repository = new FilesRepository(db);
  }

  start(): void {
    /* c8 ignore next */
    if (this.timer) return;

    this.timer = setInterval(() => {
      void this.runOnce();
    }, env.MAINTENANCE_INTERVAL_SECONDS * 1000);

    // Does not keep the event loop alive: a process with nothing else to do
    // should be free to exit.
    this.timer.unref();

    logger.info(
      { intervalSeconds: env.MAINTENANCE_INTERVAL_SECONDS },
      'Maintenance worker started',
    );
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Exposed so tests can drive a sweep deterministically. */
  async runOnce(): Promise<{ abandoned: number; purged: number; sessions: number }> {
    // A slow sweep must not overlap with the next tick and double-process rows.
    if (this.running) return { abandoned: 0, purged: 0, sessions: 0 };
    this.running = true;

    try {
      const abandoned = await this.reapAbandonedUploads();
      const purged = await this.purgeDeletedObjects();
      const sessions = await this.deleteExpiredSessions();

      if (abandoned + purged + sessions > 0) {
        logger.info({ abandoned, purged, sessions }, 'Maintenance sweep completed');
      }
      return { abandoned, purged, sessions };
    } catch (error) {
      // A failed sweep is retried on the next tick; it must never take the
      // process down.
      logger.error({ err: error }, 'Maintenance sweep failed');
      return { abandoned: 0, purged: 0, sessions: 0 };
    } finally {
      this.running = false;
    }
  }

  private async reapAbandonedUploads(): Promise<number> {
    const abandoned = await this.repository.findAbandonedUploads(new Date(), BATCH_SIZE);
    let count = 0;

    for (const file of abandoned) {
      const deleted = await this.safeDelete(file.storageKey);

      // The row is failed either way, which releases the quota it was holding
      // immediately. `purgedAt` is only stamped once the object is genuinely
      // gone, so a storage outage leaves the row eligible for the purge sweep
      // instead of silently stranding an object nobody will ever collect.
      await this.repository.markFailed(file.id);
      if (deleted) {
        await this.repository.markPurged(file.id);
      }
      count += 1;
    }
    return count;
  }

  private async purgeDeletedObjects(): Promise<number> {
    // Only what has been in the trash long enough to be past recovering.
    const cutoff = new Date(Date.now() - env.TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const purgeable = await this.repository.findPurgeable(BATCH_SIZE, cutoff);
    let count = 0;

    for (const file of purgeable) {
      // Marking a row purged after a failed delete would take it out of the
      // queue forever and leak the object.
      if (!(await this.safeDelete(file.storageKey))) continue;
      await this.repository.markPurged(file.id);
      count += 1;
    }
    return count;
  }

  private async deleteExpiredSessions(): Promise<number> {
    const result = await this.db.session.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    return result.count;
  }

  /** Returns whether the object is actually gone from storage. */
  private async safeDelete(storageKey: string): Promise<boolean> {
    try {
      await this.storage.deleteObject(storageKey);
      return true;
    } catch (error) {
      // A storage outage must not abort the sweep or take the process down; the
      // row stays queued and the next pass tries again.
      logger.warn({ err: error, storageKey }, 'Could not delete object; will retry next sweep');
      return false;
    }
  }
}
