import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  isPreviewableMimeType,
  type AbuseReportAcknowledgement,
  type CreateAbuseReport,
  type PublicFileResource,
} from '@sfs/contracts';
import { env } from '../../config/env.js';
import { NotFoundError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { getStorage } from '../../lib/storage/index.js';
import type { StorageProvider } from '../../lib/storage/types.js';
import { FilesRepository } from '../files/files.repository.js';
import { toPublicFileResource } from '../files/files.mapper.js';

/**
 * Anonymous access to publicly shared files.
 *
 * This is the only part of the API reachable without a session, so it is written
 * to the narrowest possible contract: a caller presents a token, and either a
 * file that is currently public comes back, or nothing does. There is no other
 * input, and nothing about the owner or the file's identity is disclosed.
 */
export class ShareService {
  private readonly db: PrismaClient;
  private readonly repository: FilesRepository;
  private readonly storage: StorageProvider;

  constructor(db: PrismaClient, storage: StorageProvider = getStorage()) {
    this.db = db;
    this.repository = new FilesRepository(db);
    this.storage = storage;
  }

  async getSharedFile(token: string): Promise<PublicFileResource> {
    const file = await this.requireSharedFile(token);
    return toPublicFileResource(file, file.owner, token);
  }

  async createDownloadUrl(token: string): Promise<{ url: string; filename: string }> {
    const file = await this.requireSharedFile(token);
    const url = await this.storage.createDownloadUrl({
      key: file.storageKey,
      expiresInSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      downloadFilename: file.originalName,
    });
    return { url, filename: file.originalName };
  }

  /**
   * Preview for a shared file.
   *
   * Same raster-only restriction as the owner's route. A share page shows what
   * the recipient is about to download, and for an image that is the image
   * itself rather than a generic glyph.
   */
  async createPreviewUrl(token: string): Promise<{ url: string; contentType: string }> {
    const file = await this.requireSharedFile(token);

    if (!isPreviewableMimeType(file.contentType)) {
      throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'This file has no preview');
    }

    const url = await this.storage.createPreviewUrl({
      key: file.storageKey,
      expiresInSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      contentType: file.contentType,
    });

    return { url, contentType: file.contentType };
  }

  /**
   * Records a report about a shared file.
   *
   * Deliberately says nothing back about the file. A report is filed by someone
   * who already has the link, so confirming the file exists tells them nothing
   * new — but returning a different answer for an unknown token would turn this
   * unauthenticated endpoint into a way to test tokens. Every call that passes
   * validation is acknowledged the same way.
   */
  async reportFile(
    token: string,
    input: CreateAbuseReport,
    ipAddress: string | undefined,
  ): Promise<AbuseReportAcknowledgement> {
    const file = await this.repository.findSharedByToken(token);
    const receivedAt = new Date();

    if (file) {
      const report = await this.db.abuseReport.create({
        data: {
          fileId: file.id,
          reason: input.reason,
          details: input.details?.slice(0, 2000) || null,
          contactEmail: input.contactEmail?.slice(0, 254) || null,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });

      logger.warn(
        { reportId: report.id, fileId: file.id, reason: input.reason },
        'Abuse report filed against a shared file',
      );

      return { reference: report.id, receivedAt: report.createdAt.toISOString() };
    }

    // No row to attach it to. The reporter still gets an acknowledgement, so a
    // stale link cannot be told apart from a live one.
    logger.warn({ reason: input.reason }, 'Abuse report filed against an unresolvable link');
    return { reference: randomUUID(), receivedAt: receivedAt.toISOString() };
  }

  /**
   * A revoked, private, deleted, or never-existing token all produce the same
   * 404. Anything more specific would let someone probe which tokens were once
   * real, and confirm when an owner had made a file private again.
   */
  private async requireSharedFile(token: string) {
    const file = await this.repository.findSharedByToken(token);
    if (!file) {
      throw new NotFoundError(ERROR_CODES.SHARE_NOT_FOUND, 'This link is not available');
    }
    return file;
  }
}
