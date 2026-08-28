import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  EXTENSIONS_BY_MIME,
  extensionOf,
  isEditableMimeType,
  previewKindOf,
  MAX_EDITABLE_BYTES,
  type PreviewKind,
  type CompleteUploadRequest,
  type CreateUploadRequest,
  type CreateUploadResponse,
  type FileResource,
  type ListFilesQuery,
  type Page,
  type UpdateFileRequest,
} from '@sfs/contracts';
import { env } from '../../config/env.js';
import {
  BadRequestError,
  PayloadTooLargeError,
  ConflictError,
  NotFoundError,
  UnsupportedMediaTypeError,
} from '../../lib/errors.js';
import { SharesService } from '../shares/shares.service.js';
import { getStorage } from '../../lib/storage/index.js';
import type { StorageProvider } from '../../lib/storage/types.js';
import { logger } from '../../lib/logger.js';
import { INSPECTION_PREFIX_BYTES, inspectContent } from './content-inspector.js';
import { FilesRepository } from './files.repository.js';
import { FoldersService } from '../folders/folders.service.js';
import { toFileResource } from './files.mapper.js';

/**
 * The upload lifecycle and everything a user can do to their own files.
 *
 * Authorisation is not a step in these methods; it is a parameter of every
 * repository call. There is no branch anywhere below that compares an owner id
 * to a caller id, because there is never a moment where the service is holding
 * a row it was not entitled to read.
 */
/** Preview kinds the storage service may serve inline. Text is not one. */
const INLINE_PREVIEW_KINDS: PreviewKind[] = ['image', 'video', 'audio', 'pdf'];

/** The trash is a recovery screen, not an archive to page through. */
const TRASH_PAGE_SIZE = 200;

export class FilesService {
  private readonly db: PrismaClient;
  private readonly storage: StorageProvider;
  private readonly repository: FilesRepository;
  /** Owns the rules about which folder a caller may file something into. */
  private readonly folders: FoldersService;
  /** Owns every rule about links: who may make one, and what it permits. */
  private readonly shares: SharesService;

  /**
   * The storage provider is injected with a default rather than constructed
   * inline, so tests can pass the in-memory implementation without patching
   * modules or reaching for a mocking framework.
   */
  constructor(db: PrismaClient, storage: StorageProvider = getStorage()) {
    this.db = db;
    this.storage = storage;
    this.repository = new FilesRepository(db);
    this.folders = new FoldersService(db);
    this.shares = new SharesService(db);
  }

  /**
   * Step 1 of an upload: check the user can afford it, reserve a row, and hand
   * back a ticket the browser can post the bytes to.
   *
   * The API deliberately learns nothing about the bytes here. It is issuing
   * permission to write one specific key, of one specific type, up to one
   * specific size, for a bounded window.
   */
  async createUpload(ownerId: string, input: CreateUploadRequest): Promise<CreateUploadResponse> {
    if (input.size > env.MAX_FILE_SIZE_BYTES) {
      throw new BadRequestError(
        ERROR_CODES.FILE_TOO_LARGE,
        `Files must be ${env.MAX_FILE_SIZE_BYTES} bytes or smaller`,
      );
    }

    await this.assertQuotaAllows(ownerId, input.size);

    // Refuses a folder belonging to somebody else, so a file cannot be filed
    // into a stranger's tree.
    const folderId = await this.folders.resolveParent(ownerId, input.folderId);

    /**
     * The storage key is composed entirely of server-generated values. The
     * user's filename never reaches it, which is what makes path traversal,
     * dangerous extensions and key collisions non-issues rather than things to
     * defend against.
     */
    const storageKey = `users/${ownerId}/${randomUUID()}`;
    const uploadExpiresAt = new Date(Date.now() + env.UPLOAD_TICKET_TTL_SECONDS * 1000);

    const file = await this.repository.createPending({
      ownerId,
      folderId,
      storageKey,
      originalName: normaliseFilename(input.filename),
      declaredContentType: input.contentType,
      declaredSize: input.size,
      visibility: input.visibility,
      uploadExpiresAt,
    });

    /**
     * The signed policy is capped at the size that was just reserved, not at the
     * global maximum.
     *
     * Binding the two together is what makes the quota real: the bytes storage
     * will accept are exactly the bytes charged against the user's budget. A
     * ticket capped at the global limit would let a client reserve one megabyte
     * and then legitimately write five hundred.
     */
    const ticket = await this.storage.createUploadTicket({
      key: storageKey,
      contentType: input.contentType,
      maxSizeBytes: input.size,
      expiresInSeconds: env.UPLOAD_TICKET_TTL_SECONDS,
    });

    return {
      file: toFileResource(file),
      upload: {
        method: 'POST',
        url: ticket.url,
        fields: ticket.fields,
        fileFieldName: 'file',
        expiresAt: ticket.expiresAt.toISOString(),
        maxSizeBytes: input.size,
      },
    };
  }

  /**
   * Step 3 of an upload: verify what was actually written, then publish it.
   *
   * Everything recorded from here on is measured, not claimed. If the object is
   * missing, empty, or its contents disagree with the declared type, the
   * reservation is failed and the object removed — a rejected upload must not
   * leave a payload sitting in the bucket.
   */
  async completeUpload(
    ownerId: string,
    fileId: string,
    input: CompleteUploadRequest,
  ): Promise<FileResource> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'PENDING') {
      throw new BadRequestError(
        ERROR_CODES.UPLOAD_NOT_PENDING,
        'This upload has already been finalised',
      );
    }

    const stored = await this.storage.statObject(file.storageKey);
    if (!stored) {
      throw new BadRequestError(
        ERROR_CODES.UPLOAD_INCOMPLETE,
        'No uploaded object was found for this file',
      );
    }

    if (stored.sizeBytes < 1) {
      await this.rejectUpload(file.id, file.storageKey);
      throw new BadRequestError(ERROR_CODES.FILE_EMPTY, 'The uploaded file is empty');
    }

    // The storage policy already caps this, so a violation here means the policy
    // was bypassed rather than that a user sent too much. It is still checked.
    if (stored.sizeBytes > env.MAX_FILE_SIZE_BYTES) {
      await this.rejectUpload(file.id, file.storageKey);
      throw new BadRequestError(
        ERROR_CODES.FILE_TOO_LARGE,
        `Files must be ${env.MAX_FILE_SIZE_BYTES} bytes or smaller`,
      );
    }

    const prefix = await this.storage.readPrefix(file.storageKey, INSPECTION_PREFIX_BYTES);
    const inspection = await inspectContent(prefix, file.declaredContentType);

    if (!inspection.ok) {
      await this.rejectUpload(file.id, file.storageKey);
      logger.warn(
        {
          fileId: file.id,
          ownerId,
          declared: file.declaredContentType,
          detected: inspection.detectedType,
        },
        'Rejected upload: content did not match its declared type',
      );
      throw new UnsupportedMediaTypeError(ERROR_CODES.FILE_TYPE_MISMATCH, inspection.reason);
    }

    // Re-checked against the measured size: the reservation used the client's
    // estimate, and an upload that grew past the budget must not be published.
    await this.assertQuotaAllows(ownerId, stored.sizeBytes, file.id);

    const updated = await this.repository.markReady(file.id, {
      contentType: inspection.contentType,
      size: stored.sizeBytes,
      checksumSha256: input.checksumSha256?.toLowerCase() ?? null,
    });

    return toFileResource(updated);
  }

  async list(ownerId: string, query: ListFilesQuery): Promise<Page<FileResource>> {
    // `undefined` means every folder; `null` means the top of the tree. That
    // distinction is what lets one endpoint serve both "all my files" and
    // "what is in this folder".
    const folderId =
      query.folderId === undefined
        ? undefined
        : await this.folders.resolveParent(ownerId, query.folderId);

    const result = await this.repository.list(ownerId, query, folderId);
    // One query for the whole page's links rather than one per row.
    const links = await this.shares.linksForFiles(
      ownerId,
      result.items.map((file) => file.id),
    );

    return {
      items: result.items.map((file) => toFileResource(file, links.get(file.id) ?? null)),
      pageInfo: { nextCursor: result.nextCursor, hasNextPage: result.hasNextPage },
    };
  }

  async get(ownerId: string, fileId: string): Promise<FileResource> {
    const file = await this.requireOwnedFile(ownerId, fileId);
    return toFileResource(file, await this.linkFor(ownerId, fileId));
  }

  /**
   * Rename, and switch a file between private and public.
   *
   * Going private nulls the share token rather than merely flagging the file:
   * a link that has been sent to other people must stop working, and the only
   * way to guarantee that is for the credential itself to cease to exist.
   */
  async update(ownerId: string, fileId: string, input: UpdateFileRequest): Promise<FileResource> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'READY') {
      throw new BadRequestError(
        ERROR_CODES.UPLOAD_NOT_PENDING,
        'This file is still uploading and cannot be modified yet',
      );
    }

    const data: {
      originalName?: string;
      folderId?: string | null;
    } = {};

    if (input.folderId !== undefined) {
      data.folderId = await this.folders.resolveParent(ownerId, input.folderId);
    }

    if (input.filename !== undefined) {
      const renamed = normaliseFilename(input.filename);

      /**
       * A rename may not change what the file claims to be.
       *
       * The upload path ties the extension to the type the server verified from
       * the bytes. Without the same check here, `report.pdf` could be renamed to
       * `report.png` afterwards and the name would stop describing the contents
       * — which is exactly what the extension allowlist exists to prevent.
       */
      const permitted = EXTENSIONS_BY_MIME[file.contentType as keyof typeof EXTENSIONS_BY_MIME];
      if (permitted && !permitted.includes(extensionOf(renamed))) {
        throw new BadRequestError(
          ERROR_CODES.VALIDATION_ERROR,
          `This file is ${file.contentType}, so its name must end in ${permitted
            .map((extension) => `.${extension}`)
            .join(' or ')}`,
          [{ path: 'body.filename', message: 'Extension does not match the file type' }],
        );
      }

      data.originalName = renamed;
    }

    await this.repository.update(ownerId, fileId, data);

    /*
      Visibility is the simple face of sharing, and it now drives the same
      machinery the richer links use: making a file public mints a VIEW link,
      making it private revokes every link to it. Keeping one mechanism means a
      file cannot end up private with a working URL, which two parallel systems
      would eventually allow.
    */
    const nextVisibility = input.visibility ?? file.visibility;

    if (nextVisibility === 'PRIVATE') {
      await this.shares.revokeAllForFile(ownerId, fileId);
    } else {
      const existing = await this.linkFor(ownerId, fileId);
      if (!existing) {
        await this.shares.shareFile(ownerId, fileId, { role: 'VIEW' });
      } else if (input.rotateShareToken) {
        // Re-minted on request, so an owner can retract a link that spread
        // further than they intended.
        await this.shares.rotateForFile(ownerId, fileId);
      }
    }

    const updated = await this.requireOwnedFile(ownerId, fileId);
    return toFileResource(updated, await this.linkFor(ownerId, fileId));
  }

  /** The live link to one file, or null. */
  private async linkFor(ownerId: string, fileId: string) {
    return (await this.shares.linksForFiles(ownerId, [fileId])).get(fileId) ?? null;
  }

  async remove(ownerId: string, fileId: string): Promise<void> {
    const result = await this.repository.softDelete(ownerId, fileId);
    if (result.count === 0) {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'File not found');
    }
    // The row is gone from the user's view immediately; the object is removed
    // from storage by the maintenance worker, so a delete never has to wait on
    // a network call to a third party.
  }

  /**
   * What is in the trash.
   *
   * Deleting has always been reversible in the database; this is what makes it
   * reversible for the person who did it. Rows here are still counted against
   * nothing — the quota only counts files that are not deleted — so a full
   * trash never blocks an upload.
   */
  async listTrash(ownerId: string): Promise<FileResource[]> {
    const files = await this.repository.listDeleted(ownerId, TRASH_PAGE_SIZE);
    // No links: a deleted file's shares were revoked when it was deleted, and
    // restoring must not bring them back.
    return files.map((file) => toFileResource(file, null));
  }

  /**
   * Puts a file back where it was, or at the top of the tree if that folder is
   * itself gone.
   */
  async restore(ownerId: string, fileId: string): Promise<FileResource> {
    const file = await this.repository.findDeleted(ownerId, fileId);
    if (!file) throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'File not found');

    await this.assertQuotaAllows(ownerId, Number(file.size), file.id);

    const folderStillThere =
      file.folderId === null ? true : Boolean(await this.folders.exists(ownerId, file.folderId));

    await this.repository.restore(ownerId, fileId, folderStillThere ? file.folderId : null);

    const restored = await this.requireOwnedFile(ownerId, fileId);
    logger.info({ ownerId, fileId }, 'File restored from trash');
    return toFileResource(restored, null);
  }

  /**
   * Empties one file out of the trash for good.
   *
   * The row is dated into the past rather than deleted here, so the object is
   * removed by the same sweep that removes everything else. One code path
   * deletes bytes, and it is the one that already handles a storage outage.
   */
  async purge(ownerId: string, fileId: string): Promise<void> {
    const result = await this.repository.expireNow(ownerId, fileId);
    if (result.count === 0) {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'File not found');
    }
    logger.info({ ownerId, fileId }, 'File emptied from trash');
  }

  /** A short-lived, attachment-forced URL for the owner of a file. */
  async createDownloadUrl(
    ownerId: string,
    fileId: string,
  ): Promise<{ url: string; filename: string; expiresAt: string }> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'READY') {
      throw new BadRequestError(
        ERROR_CODES.UPLOAD_INCOMPLETE,
        'This file is not available for download yet',
      );
    }

    const url = await this.storage.createDownloadUrl({
      key: file.storageKey,
      expiresInSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      downloadFilename: file.originalName,
    });

    return {
      url,
      filename: file.originalName,
      expiresAt: new Date(Date.now() + env.DOWNLOAD_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /**
   * A URL that renders this file in an <img> tag.
   *
   * Refuses anything that is not a raster image. The check is on the content
   * type the server established by reading the bytes, not on the one the client
   * declared, so a file cannot talk its way into being served inline.
   */
  async createPreviewUrl(
    ownerId: string,
    fileId: string,
  ): Promise<{ url: string; contentType: string; expiresAt: string }> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'READY') {
      throw new BadRequestError(ERROR_CODES.UPLOAD_INCOMPLETE, 'This file is not available yet');
    }

    /*
      Widened past images, but not to everything. A browser decodes an image,
      a video and an audio track into media and nothing else; a PDF is rendered
      by the browser's own viewer, which is sandboxed and — crucially — pointed
      at the storage origin rather than this app's, so a PDF that does execute
      script finds no session and no DOM of ours there.

      Text is deliberately absent: it is read through `readTextContent` and put
      into an element as text, never served as a document, because a file whose
      bytes are HTML must never be handed to a browser to interpret.
    */
    if (!INLINE_PREVIEW_KINDS.includes(previewKindOf(file.contentType))) {
      throw new UnsupportedMediaTypeError(
        ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
        'This file type cannot be previewed',
      );
    }

    const url = await this.storage.createPreviewUrl({
      key: file.storageKey,
      expiresInSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      contentType: file.contentType,
    });

    return {
      url,
      contentType: file.contentType,
      expiresAt: new Date(Date.now() + env.DOWNLOAD_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /**
   * The bytes of a small text file, as text.
   *
   * Read through the API rather than handed to the browser as a document. The
   * client puts the result into an element as text, so what comes back is shown
   * rather than interpreted — which is the only safe way to open a file whose
   * contents might be HTML.
   */
  async readTextContent(
    ownerId: string,
    fileId: string,
  ): Promise<{ content: string; contentType: string; truncated: boolean }> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'READY') {
      throw new BadRequestError(ERROR_CODES.UPLOAD_INCOMPLETE, 'This file is not available yet');
    }

    if (!isEditableMimeType(file.contentType)) {
      throw new UnsupportedMediaTypeError(
        ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
        'This file is not text',
      );
    }

    // Bounded regardless of what the row says: the cap is about how much this
    // process is willing to hold, not about how big the file claims to be.
    const bytes = await this.storage.readPrefix(file.storageKey, MAX_EDITABLE_BYTES + 1);
    const truncated = bytes.byteLength > MAX_EDITABLE_BYTES;

    return {
      content: bytes.subarray(0, MAX_EDITABLE_BYTES).toString('utf8'),
      contentType: file.contentType,
      truncated,
    };
  }

  /**
   * Replaces the contents of a text file.
   *
   * Editing is a write of the whole object, not a patch: these are small files,
   * and a partial write that fails halfway would leave a document nobody asked
   * for. The recorded size and checksum are updated from what was actually
   * stored, so the metadata never describes a previous version.
   *
   * The type cannot change. A `.txt` that could be rewritten into something
   * else would undo the extension-matches-content rule the upload path enforces.
   */
  async writeTextContent(ownerId: string, fileId: string, content: string): Promise<FileResource> {
    const file = await this.requireOwnedFile(ownerId, fileId);

    if (file.status !== 'READY') {
      throw new BadRequestError(ERROR_CODES.UPLOAD_INCOMPLETE, 'This file is not available yet');
    }

    if (!isEditableMimeType(file.contentType)) {
      throw new UnsupportedMediaTypeError(
        ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
        'This file is not text',
      );
    }

    const bytes = Buffer.from(content, 'utf8');
    if (bytes.byteLength > MAX_EDITABLE_BYTES) {
      throw new PayloadTooLargeError('That is too long to save in the editor');
    }

    // Growth is charged like any other upload: an edit that would take the
    // account past its quota is refused, not quietly allowed.
    const growth = bytes.byteLength - Number(file.size);
    if (growth > 0) await this.assertQuotaAllows(ownerId, growth);

    await this.storage.putSmallObject({
      key: file.storageKey,
      body: bytes,
      contentType: file.contentType,
      maxSizeBytes: MAX_EDITABLE_BYTES,
    });

    const updated = await this.repository.markReady(fileId, {
      contentType: file.contentType,
      size: bytes.byteLength,
      checksumSha256: sha256Of(bytes),
    });

    logger.info({ ownerId, fileId, size: bytes.byteLength }, 'Text file edited');
    return toFileResource(updated, await this.linkFor(ownerId, fileId));
  }

  // -- internals ----------------------------------------------------------

  /**
   * Loads a file the caller owns, or raises 404.
   *
   * The same answer is given for a file that does not exist and for one that
   * belongs to somebody else. Distinguishing them would turn the id space into
   * an oracle for discovering which files exist.
   */
  private async requireOwnedFile(ownerId: string, fileId: string) {
    const file = await this.repository.findOwned(ownerId, fileId);
    if (!file) {
      throw new NotFoundError(ERROR_CODES.FILE_NOT_FOUND, 'File not found');
    }
    return file;
  }

  private async assertQuotaAllows(
    ownerId: string,
    incomingBytes: number,
    excludeFileId?: string,
  ): Promise<void> {
    const user = await this.db.user.findUnique({
      where: { id: ownerId },
      select: { quotaBytes: true },
    });

    /* c8 ignore next 3 -- the caller is authenticated, so the row exists */
    if (!user) {
      throw new NotFoundError(ERROR_CODES.NOT_FOUND, 'Account not found');
    }

    const [used, reserved] = await Promise.all([
      this.repository.sumUsedBytes(ownerId),
      this.repository.sumReservedBytes(ownerId, new Date()),
    ]);

    // On completion the file's own reservation is already counted in `reserved`,
    // so it is subtracted to avoid charging the same bytes twice.
    const alreadyCounted = excludeFileId ? incomingBytes : 0;
    const projected = used + reserved - alreadyCounted + incomingBytes;
    const quota = Number(user.quotaBytes);

    if (projected > quota) {
      throw new ConflictError(
        ERROR_CODES.QUOTA_EXCEEDED,
        'This upload would exceed your storage quota',
        { ownerId, used, reserved, incomingBytes, quota },
      );
    }
  }

  /** Fails a reservation and removes whatever was written under its key. */
  private async rejectUpload(fileId: string, storageKey: string): Promise<void> {
    await this.repository.markFailed(fileId);
    try {
      await this.storage.deleteObject(storageKey);
    } catch (error) {
      // The object is already marked deleted in the database, so the reaper will
      // retry. Failing the request here would hide the real, more useful error.
      logger.error({ err: error, fileId, storageKey }, 'Could not remove a rejected upload');
    }
  }
}

/**
 * Unicode normalisation for the stored display name.
 *
 * Two filenames that look identical can be different byte sequences (`é` as one
 * code point or as `e` plus a combining accent). Normalising to NFC keeps search
 * and sorting predictable. Structural safety of the name is already guaranteed
 * by the schema, which rejects separators, control characters and NUL.
 */
function normaliseFilename(filename: string): string {
  return filename.normalize('NFC').trim();
}

/** The digest recorded for an edited file, so the metadata matches the bytes. */
function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
