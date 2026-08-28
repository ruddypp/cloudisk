import { randomUUID } from 'node:crypto';
import type { File, Folder, PrismaClient, Share } from '@prisma/client';
import {
  ERROR_CODES,
  canPreviewInline,
  permissionsFor,
  type AbuseReportAcknowledgement,
  type CreateAbuseReport,
  type CreateFolderRequest,
  type CreateUploadRequest,
  type CompleteUploadRequest,
  type CreateUploadResponse,
  type SharedFileResource,
  type SharedFolderContents,
  type SharedFolderResource,
  type SharedView,
  type UpdateFileRequest,
  type UpdateFolderRequest,
} from '@sfs/contracts';
import { env } from '../../config/env.js';
import { ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { getStorage } from '../../lib/storage/index.js';
import type { StorageProvider } from '../../lib/storage/types.js';
import { FilesRepository } from '../files/files.repository.js';
import { FilesService } from '../files/files.service.js';
import { FoldersRepository } from '../folders/folders.repository.js';
import { FoldersService } from '../folders/folders.service.js';
import { SharesRepository, type ShareWithTarget } from './shares.repository.js';
import { toSharedFile, toSharedFolder } from './shares.mapper.js';

/**
 * Everything reachable with a link and no account — the other half of this
 * module, entered by people the owner has never met.
 *
 * This is the only part of the API that answers without a session, and the
 * whole file is written around one rule: **a token is a capability, not an
 * identity.** Presenting one says what may be touched, never who is touching
 * it, so every request re-derives the boundary rather than trusting anything
 * the caller sent.
 *
 * The boundary is `resolve()`. It turns a token into a share, and every method
 * below goes through it before doing anything. For a folder share it also
 * computes the subtree the link covers, and any id the caller names — a file to
 * download, a folder to open, a thing to rename — must be inside it. An id that
 * belongs to the same owner but sits outside the shared folder is answered
 * exactly like an id that does not exist.
 *
 * What a link holder can never do, whatever their role:
 *
 *   - see the owner's email, their id, or anything outside the shared item
 *   - change the share, create another one, or discover its role from outside
 *   - reach a sibling of the shared folder, or its parent
 *
 * An editor additionally cannot delete the shared root itself. Someone handed
 * a folder to work in should not be able to remove the thing they were given.
 */
export class ShareAccessService {
  private readonly db: PrismaClient;
  private readonly shares: SharesRepository;
  private readonly files: FilesRepository;
  private readonly folders: FoldersRepository;
  private readonly filesService: FilesService;
  private readonly foldersService: FoldersService;
  private readonly storage: StorageProvider;

  constructor(db: PrismaClient, storage: StorageProvider = getStorage()) {
    this.db = db;
    this.shares = new SharesRepository(db);
    this.files = new FilesRepository(db);
    this.folders = new FoldersRepository(db);
    this.filesService = new FilesService(db, storage);
    this.foldersService = new FoldersService(db);
    this.storage = storage;
  }

  // -- reading ------------------------------------------------------------

  /** What opening the link shows: one file, or one folder and its contents. */
  async getSharedView(token: string, folderId?: string): Promise<SharedView> {
    const access = await this.resolve(token);

    const base: Omit<SharedView, 'target' | 'name'> = {
      role: access.share.role,
      permissions: permissionsFor(access.share.role, access.file ? 'FILE' : 'FOLDER'),
      ownerDisplayName: access.owner.displayName,
      expiresAt: access.share.expiresAt?.toISOString() ?? null,
      links: { report: { href: `/api/v1/shares/${token}/reports`, method: 'POST' } },
    };

    if (access.file) {
      return {
        ...base,
        target: 'FILE',
        name: access.file.originalName,
        file: toSharedFile(access.file, token),
      };
    }

    /* c8 ignore next -- resolve() returns one target or the other, never neither */
    if (!access.root) throw new NotFoundError(ERROR_CODES.SHARE_NOT_FOUND, 'This link is not available');

    const contents = await this.contentsOf(access, folderId ?? access.root.id, token);
    return { ...base, target: 'FOLDER', name: access.root.name, contents };
  }

  async createDownloadUrl(token: string, fileId?: string): Promise<{ url: string; filename: string }> {
    const file = await this.requireFile(token, fileId);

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
   * The same rule as the owner's route, from the same list. It used to be
   * narrower — images only — which meant a shared video could not be played by
   * the person it was shared with, while playing perfectly for its owner. A
   * link that grants less than the feature promises is worse than no link.
   */
  async createPreviewUrl(
    token: string,
    fileId?: string,
  ): Promise<{ url: string; contentType: string }> {
    const file = await this.requireFile(token, fileId);

    if (!canPreviewInline(file.contentType)) {
      throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'This file has no preview');
    }

    const url = await this.storage.createPreviewUrl({
      key: file.storageKey,
      expiresInSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      contentType: file.contentType,
    });

    return { url, contentType: file.contentType };
  }

  // -- editing, for links that permit it -----------------------------------

  /**
   * Reserves an upload inside the shared folder.
   *
   * The bytes are charged to the owner's quota, not to nobody's: the files land
   * in their account, count against their storage, and are theirs to delete. An
   * editor is spending someone else's allowance, which is what makes revoking a
   * link the owner's most important control.
   *
   * Everything else about the upload is unchanged — the same size ceiling, the
   * same extension allowlist, the same content inspection on completion. A link
   * relaxes who may upload, never what may be uploaded.
   */
  async createUpload(token: string, input: CreateUploadRequest): Promise<CreateUploadResponse> {
    const access = await this.requireEditor(token);
    // Refuses a file share outright: there is nowhere to put anything.
    const folderId = this.requireFolderInside(access, input.folderId);

    return this.filesService.createUpload(access.share.ownerId, {
      ...input,
      folderId,
      // A file uploaded through a link is not independently public. Its
      // reachability is the folder share, and revoking that must take it away.
      visibility: 'PRIVATE',
    });
  }

  async completeUpload(
    token: string,
    fileId: string,
    input: CompleteUploadRequest,
  ): Promise<SharedFileResource> {
    const access = await this.requireEditor(token);
    // Checked before completion as well as after: the pending row already has a
    // folder, and it has to be one this link covers.
    await this.requireOwnFileInside(access, fileId, { allowPending: true });

    await this.filesService.completeUpload(access.share.ownerId, fileId, input);
    logger.info({ token: redact(token), fileId }, 'File uploaded through a share link');

    // Resolved again, so the returned row carries the confirmed size and type
    // rather than the pending ones the check was made against.
    return toSharedFile(await this.requireOwnFileInside(await this.resolve(token), fileId), token);
  }

  async renameFile(
    token: string,
    fileId: string,
    input: UpdateFileRequest,
  ): Promise<SharedFileResource> {
    const access = await this.requireEditor(token);
    await this.requireOwnFileInside(access, fileId);

    /*
      Only the name. An editor may not change visibility, mint a share, or move
      a file out of the folder they were given — the first two are the owner's
      alone, and the third would be a way to lift a file out of the boundary
      this link is confined to.
     */
    if (input.filename === undefined) {
      throw new ForbiddenError('A link can change the name of a file, nothing else');
    }

    await this.filesService.update(access.share.ownerId, fileId, { filename: input.filename });

    // Re-read rather than reusing the row the boundary check returned: for a
    // file share that row is the one resolved from the token, and it still
    // holds the name from before the rename.
    return toSharedFile(await this.requireOwnFileInside(await this.resolve(token), fileId), token);
  }

  async deleteFile(token: string, fileId: string): Promise<void> {
    const access = await this.requireEditor(token);
    await this.requireOwnFileInside(access, fileId);

    await this.filesService.remove(access.share.ownerId, fileId);
    logger.info({ token: redact(token), fileId }, 'File deleted through a share link');
  }

  async createFolder(token: string, input: CreateFolderRequest): Promise<SharedFolderResource> {
    const access = await this.requireEditor(token);
    const parentId = this.requireFolderInside(access, input.parentId);

    const folder = await this.foldersService.create(access.share.ownerId, {
      name: input.name,
      parentId,
    });

    // Rebuilt as the shared shape rather than passed through: the owner's
    // resource carries a `share` field, and a link holder has no business
    // learning whether the folder they just made is shared elsewhere.
    return {
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      itemCount: folder.itemCount,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
    };
  }

  async renameFolder(
    token: string,
    folderId: string,
    input: UpdateFolderRequest,
  ): Promise<SharedFolderResource> {
    const access = await this.requireEditor(token);
    this.requireFolderInside(access, folderId);

    if (input.name === undefined) {
      throw new ForbiddenError('A link can change the name of a folder, nothing else');
    }
    // The shared folder itself is the thing that was given out. Renaming it
    // through the link would rename it in the owner's own dashboard.
    if (folderId === access.root?.id) {
      throw new ForbiddenError('The shared folder itself cannot be changed through its link');
    }

    const folder = await this.foldersService.update(access.share.ownerId, folderId, {
      name: input.name,
    });

    return {
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      itemCount: folder.itemCount,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
    };
  }

  async deleteFolder(token: string, folderId: string): Promise<void> {
    const access = await this.requireEditor(token);
    this.requireFolderInside(access, folderId);

    if (folderId === access.root?.id) {
      throw new ForbiddenError('The shared folder itself cannot be deleted through its link');
    }

    await this.foldersService.remove(access.share.ownerId, folderId);
    logger.info({ token: redact(token), folderId }, 'Folder deleted through a share link');
  }

  // -- abuse reporting -----------------------------------------------------

  /**
   * Records a report about a shared item.
   *
   * Deliberately says nothing back. A report is filed by someone who already
   * has the link, so confirming the target exists tells them nothing new — but
   * returning a different answer for an unknown token would turn this
   * unauthenticated endpoint into a way to test tokens. Every call that passes
   * validation is acknowledged the same way.
   */
  async reportFile(
    token: string,
    input: CreateAbuseReport,
    ipAddress: string | undefined,
  ): Promise<AbuseReportAcknowledgement> {
    const share = await this.shares.findLiveByToken(token, new Date());
    const fileId = share?.fileId ?? (await this.firstFileInside(share));
    const receivedAt = new Date();

    if (fileId) {
      const report = await this.db.abuseReport.create({
        data: {
          fileId,
          reason: input.reason,
          details: input.details?.slice(0, 2000) || null,
          contactEmail: input.contactEmail?.slice(0, 254) || null,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
        },
      });

      logger.warn(
        { reportId: report.id, fileId, reason: input.reason },
        'Abuse report filed against a shared file',
      );

      return { reference: report.id, receivedAt: report.createdAt.toISOString() };
    }

    // Nothing to attach it to. The reporter still gets an acknowledgement, so a
    // stale link cannot be told apart from a live one.
    logger.warn({ reason: input.reason }, 'Abuse report filed against an unresolvable link');
    return { reference: randomUUID(), receivedAt: receivedAt.toISOString() };
  }

  // -- the boundary --------------------------------------------------------

  /**
   * Turns a token into everything the request is allowed to touch.
   *
   * A revoked, expired, deleted, or never-existing token all produce the same
   * 404. Anything more specific would let someone probe which tokens were once
   * real, and confirm when an owner had withdrawn a link.
   */
  private async resolve(token: string): Promise<Access> {
    const share = await this.shares.findLiveByToken(token, new Date());
    if (!share) {
      throw new NotFoundError(ERROR_CODES.SHARE_NOT_FOUND, 'This link is not available');
    }

    if (share.file) {
      return { share, owner: share.owner, file: share.file, root: null, subtree: [] };
    }

    /* c8 ignore next -- the repository refuses a share with neither target */
    if (!share.folder) {
      throw new NotFoundError(ERROR_CODES.SHARE_NOT_FOUND, 'This link is not available');
    }

    // The subtree is read per request rather than cached: a folder moved or
    // deleted between two requests must change what the link reaches, and a
    // stale answer here would be a stale permission.
    const subtree = await this.folders.subtreeIds(share.ownerId, share.folder.id);
    return { share, owner: share.owner, file: null, root: share.folder, subtree };
  }

  private async requireEditor(token: string): Promise<Access> {
    const access = await this.resolve(token);
    if (access.share.role !== 'EDIT') {
      // 403 rather than 404: the link is real and the holder knows it. Hiding
      // that would only make a read-only link look broken.
      throw new ForbiddenError('This link is view-only');
    }
    return access;
  }

  /** The file a read request names, whether it is a file share or a folder one. */
  private async requireFile(token: string, fileId: string | undefined): Promise<File> {
    const access = await this.resolve(token);

    if (access.file) {
      // A file share addresses exactly one file. An id is accepted only if it
      // is that file, so a token cannot be pointed at a different row.
      if (fileId && fileId !== access.file.id) {
        throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'This link is not available');
      }
      return access.file;
    }

    if (!fileId) {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'This link is not available');
    }

    return this.requireOwnFileInside(access, fileId);
  }

  /**
   * A file that belongs to the share's owner *and* sits inside the shared
   * folder. Both halves matter: ownership alone would expose the owner's whole
   * account to anyone holding any of their links.
   */
  private async requireOwnFileInside(
    access: Access,
    fileId: string,
    options: { allowPending?: boolean } = {},
  ): Promise<File> {
    /*
      A link to a single file has no subtree to check against — the file *is*
      the boundary. Accepting only that one id is the same rule stated for a
      collection of one, and without this branch an edit link to a file would
      advertise a rename it then refused.
    */
    if (access.file) {
      if (fileId !== access.file.id) {
        throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'This link is not available');
      }
      return access.file;
    }

    const file = await this.files.findOwned(access.share.ownerId, fileId);

    const usable = file && (options.allowPending ? true : file.status === 'READY');
    if (!file || !usable || !file.folderId || !access.subtree.includes(file.folderId)) {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'This link is not available');
    }

    return file;
  }

  /** A folder inside the share, or the shared folder itself. */
  private requireFolderInside(access: Access, folderId: string | null | undefined): string {
    if (!access.root) {
      throw new ForbiddenError('This link points at a single file');
    }

    const target = folderId ?? access.root.id;
    if (!access.subtree.includes(target)) {
      throw new NotFoundError(ERROR_CODES.FOLDER_NOT_FOUND, 'This link is not available');
    }

    return target;
  }

  /** One place inside a shared folder, with its path stopping at the root. */
  private async contentsOf(
    access: Access,
    folderId: string,
    token: string,
  ): Promise<SharedFolderContents> {
    const target = this.requireFolderInside(access, folderId);

    const [folder, children, files, ancestors] = await Promise.all([
      this.folders.findOwned(access.share.ownerId, target),
      this.folders.listChildren(access.share.ownerId, target),
      this.db.file.findMany({
        where: {
          ownerId: access.share.ownerId,
          folderId: target,
          deletedAt: null,
          status: 'READY',
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.folders.ancestorsOf(access.share.ownerId, target),
    ]);

    /* c8 ignore next -- the id came from the subtree read moments earlier */
    if (!folder) throw new NotFoundError(ERROR_CODES.FOLDER_NOT_FOUND, 'This link is not available');

    /*
      The path is cut at the share root. Someone given a subfolder must not
      learn the names of the folders it sits inside — that is the owner's
      filing, not part of what was shared.
    */
    const rootIndex = ancestors.findIndex((crumb) => crumb.id === access.root?.id);
    const path = (rootIndex >= 0 ? ancestors.slice(rootIndex) : ancestors).slice(0, -1);

    return {
      folder: {
        ...toSharedFolder(folder),
        // The root presents as the top of this view, whatever it is inside the
        // owner's own tree.
        parentId: folder.id === access.root?.id ? null : folder.parentId,
      },
      path,
      folders: children.map((child) =>
        toSharedFolder(child, child._count.children + child._count.files),
      ),
      files: files.map((file) => toSharedFile(file, token)),
    };
  }

  /** Any file under an unresolved share, so a report has something to attach to. */
  private async firstFileInside(share: ShareWithTarget | null): Promise<string | null> {
    if (!share?.folder) return null;

    const ids = await this.folders.subtreeIds(share.ownerId, share.folder.id);
    const file = await this.db.file.findFirst({
      where: { ownerId: share.ownerId, folderId: { in: ids }, deletedAt: null },
      select: { id: true },
    });

    return file?.id ?? null;
  }
}

/** What one request may touch, derived fresh from the token every time. */
interface Access {
  share: Share;
  owner: { displayName: string | null };
  /** Set for a file share. */
  file: File | null;
  /**
   * Set for a folder share: the folder the link points at. Null for a file
   * share, and typed that way rather than asserted away — a lie here becomes a
   * crash at the one place the boundary is decided.
   */
  root: Folder | null;
  /** That folder and every folder beneath it. Empty for a file share. */
  subtree: string[];
}

/** Tokens are credentials, so only a fingerprint of one reaches the log. */
function redact(token: string): string {
  return `${token.slice(0, 6)}…`;
}
