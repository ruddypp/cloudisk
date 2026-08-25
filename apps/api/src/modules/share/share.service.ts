import type { PrismaClient } from '@prisma/client';
import { ERROR_CODES, isPreviewableMimeType, type PublicFileResource } from '@sfs/contracts';
import { env } from '../../config/env.js';
import { NotFoundError } from '../../lib/errors.js';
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
  private readonly repository: FilesRepository;
  private readonly storage: StorageProvider;

  constructor(db: PrismaClient, storage: StorageProvider = getStorage()) {
    this.repository = new FilesRepository(db);
    this.storage = storage;
  }

  async getSharedFile(token: string): Promise<PublicFileResource> {
    const file = await this.requireSharedFile(token);
    return toPublicFileResource(file, file.owner);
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
