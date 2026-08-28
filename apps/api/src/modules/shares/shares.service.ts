import type { PrismaClient, Share, ShareRole } from '@prisma/client';
import {
  ERROR_CODES,
  type CreateShareRequest,
  type ShareResource,
  type UpdateShareRequest,
} from '@sfs/contracts';
import { NotFoundError } from '../../lib/errors.js';
import { generateShareToken } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { FoldersRepository } from '../folders/folders.repository.js';
import { FilesRepository } from '../files/files.repository.js';
import { SharesRepository } from './shares.repository.js';
import { toShareResource } from './shares.mapper.js';

/**
 * Creating, changing and revoking links — the owner's side of sharing.
 *
 * One module, two halves, named for who reaches them. `shares.*` is entered
 * with a session and may name anything the caller owns; `share-access.*` is
 * entered with nothing but a token and may name only what that token covers.
 * They share this module's repository and mapper, and nothing else: a helper
 * written for the owner's side cannot quietly become reachable from the
 * anonymous one, which is the property worth protecting here.
 */
export class SharesService {
  private readonly shares: SharesRepository;
  private readonly files: FilesRepository;
  private readonly folders: FoldersRepository;

  constructor(db: PrismaClient) {
    this.shares = new SharesRepository(db);
    this.files = new FilesRepository(db);
    this.folders = new FoldersRepository(db);
  }

  /**
   * Shares one file.
   *
   * A file may have one live link at a time. Asking again with a different role
   * changes the existing link rather than minting a second one: two live tokens
   * for the same file is a state an owner cannot reason about, and revoking
   * "the" link would leave the other one working.
   */
  async shareFile(
    ownerId: string,
    fileId: string,
    input: CreateShareRequest,
  ): Promise<ShareResource> {
    const file = await this.files.findOwned(ownerId, fileId);
    if (!file || file.status !== 'READY') {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'File not found');
    }

    const existing = (await this.shares.liveForFiles(ownerId, [fileId], new Date()))[0];
    if (existing) return this.applyChange(ownerId, existing, input);

    const share = await this.shares.create({
      token: generateShareToken(),
      ownerId,
      fileId,
      role: input.role,
      expiresAt: expiryFrom(input.expiresInDays),
    });

    // The file's own flag follows the link, so "Shared" in the dashboard keeps
    // meaning what it always meant.
    await this.files.update(ownerId, fileId, { visibility: 'PUBLIC' });

    logger.info({ ownerId, fileId, role: share.role }, 'File shared');
    return toShareResource(share);
  }

  async shareFolder(
    ownerId: string,
    folderId: string,
    input: CreateShareRequest,
  ): Promise<ShareResource> {
    const folder = await this.folders.findOwned(ownerId, folderId);
    if (!folder) {
      throw new NotFoundError(ERROR_CODES.FOLDER_NOT_FOUND, 'Folder not found');
    }

    const existing = (await this.shares.liveForFolders(ownerId, [folderId], new Date()))[0];
    if (existing) return this.applyChange(ownerId, existing, input);

    const share = await this.shares.create({
      token: generateShareToken(),
      ownerId,
      folderId,
      role: input.role,
      expiresAt: expiryFrom(input.expiresInDays),
    });

    logger.info({ ownerId, folderId, role: share.role }, 'Folder shared');
    return toShareResource(share);
  }

  async update(
    ownerId: string,
    shareId: string,
    input: UpdateShareRequest,
  ): Promise<ShareResource> {
    const share = await this.shares.findOwned(ownerId, shareId);
    if (!share) throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'Share not found');

    return this.applyChange(ownerId, share, {
      role: input.role ?? share.role,
      ...(input.expiresInDays !== undefined
        ? { expiresInDays: input.expiresInDays ?? undefined }
        : {}),
      clearExpiry: input.expiresInDays === null,
    });
  }

  /**
   * Revokes a link.
   *
   * The token stops working at once for everyone holding it, which is the only
   * thing revocation can honestly promise — what a recipient already downloaded
   * is theirs, and no product can take that back.
   */
  async revoke(ownerId: string, shareId: string): Promise<void> {
    const share = await this.shares.findOwned(ownerId, shareId);
    if (!share) throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'Share not found');

    await this.shares.revoke(ownerId, shareId);
    if (share.fileId) {
      await this.files.update(ownerId, share.fileId, { visibility: 'PRIVATE' });
    }

    logger.info({ ownerId, shareId }, 'Share revoked');
  }

  /**
   * Replaces a file's link with a new one.
   *
   * Used when a link has spread further than its owner intended: the old token
   * is burned, and anyone still holding it gets the same answer as someone
   * holding a token that never existed.
   */
  async rotateForFile(ownerId: string, fileId: string): Promise<ShareResource | null> {
    const existing = (await this.shares.liveForFiles(ownerId, [fileId], new Date()))[0];
    if (!existing) return null;

    await this.shares.revoke(ownerId, existing.id);
    const share = await this.shares.create({
      token: generateShareToken(),
      ownerId,
      fileId,
      role: existing.role,
      expiresAt: existing.expiresAt,
    });

    return toShareResource(share);
  }

  /**
   * Kills every link to one file.
   *
   * Used by the visibility toggle and by delete. Plural because a file may have
   * accumulated more than one over its life — only one is ever live, but this
   * is the statement that guarantees it.
   */
  async revokeAllForFile(ownerId: string, fileId: string): Promise<void> {
    await this.shares.revokeAllForFile(ownerId, fileId);
  }

  /** Every live link straight to these files, keyed by file id. */
  async linksForFiles(ownerId: string, fileIds: string[]): Promise<Map<string, Share>> {
    if (fileIds.length === 0) return new Map();
    const shares = await this.shares.liveForFiles(ownerId, fileIds, new Date());
    return new Map(shares.map((share) => [share.fileId!, share]));
  }

  async linksForFolders(ownerId: string, folderIds: string[]): Promise<Map<string, Share>> {
    if (folderIds.length === 0) return new Map();
    const shares = await this.shares.liveForFolders(ownerId, folderIds, new Date());
    return new Map(shares.map((share) => [share.folderId!, share]));
  }

  // -- internals ----------------------------------------------------------

  private async applyChange(
    ownerId: string,
    share: Share,
    input: { role?: ShareRole; expiresInDays?: number; clearExpiry?: boolean },
  ): Promise<ShareResource> {
    await this.shares.update(ownerId, share.id, {
      ...(input.role ? { role: input.role } : {}),
      ...(input.clearExpiry
        ? { expiresAt: null }
        : input.expiresInDays !== undefined
          ? { expiresAt: expiryFrom(input.expiresInDays) }
          : {}),
    });

    const updated = await this.shares.findOwned(ownerId, share.id);
    /* c8 ignore next -- the row was just read and updated inside one request */
    if (!updated) throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'Share not found');

    return toShareResource(updated);
  }
}

function expiryFrom(days: number | undefined): Date | null {
  if (days === undefined) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}
