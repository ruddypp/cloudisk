import { z } from 'zod';
import { MAX_EDITABLE_BYTES } from './constants';
import type { ShareRole } from './shares';
import {
  ALLOWED_MIME_TYPES,
  BLOCKED_FILE_EXTENSIONS,
  EXTENSIONS_BY_MIME,
  MAX_FILENAME_LENGTH,
  MAX_FILE_SIZE_BYTES,
  MIN_FILE_SIZE_BYTES,
  RESERVED_FILENAMES,
  WINDOWS_RESERVED_BASENAMES,
  isAllowedExtension,
  type AllowedMimeType,
} from './constants';
import { folderRefSchema } from './folders';
import { paginationQuerySchema } from './pagination';

export const FILE_VISIBILITY = ['PRIVATE', 'PUBLIC'] as const;
export type FileVisibility = (typeof FILE_VISIBILITY)[number];

/**
 * PENDING  an upload ticket exists but the object has not been confirmed
 * READY    the object exists in storage and passed server-side inspection
 * FAILED   inspection rejected the object; it is scheduled for removal
 */
export const FILE_STATUS = ['PENDING', 'READY', 'FAILED'] as const;
export type FileStatus = (typeof FILE_STATUS)[number];

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

/**
 * Every dot-separated segment after the first.
 *
 * `shell.php.jpg` yields `['php', 'jpg']`. Looking only at the last one is the
 * double-extension bypass the OWASP File Upload Cheat Sheet names first, so the
 * blocked-extension check runs over all of them.
 */
export function extensionSegmentsOf(filename: string): string[] {
  return filename.toLowerCase().split('.').slice(1).filter(Boolean);
}

/** The part before the first dot, which is what Windows reserves device names on. */
function baseNameOf(filename: string): string {
  const dot = filename.indexOf('.');
  return (dot === -1 ? filename : filename.slice(0, dot)).toLowerCase();
}

const isBlockedExtension = (value: string): boolean =>
  (BLOCKED_FILE_EXTENSIONS as readonly string[]).includes(value);

/**
 * The original filename.
 *
 * It is display metadata and never becomes a storage key or a path — that is
 * handled by generating the key from server-side UUIDs. It is still validated
 * to the letter of the OWASP guidance, because it is echoed into a
 * `Content-Disposition` header and written to other people's disks, and because
 * a name that cannot be saved is not a name worth storing.
 *
 * Checked in order: length, characters, traversal, hidden and shell-hostile
 * forms, reserved names, every extension segment, and finally the extension
 * allowlist.
 */
export const filenameSchema = z
  .string()
  // Leading and trailing whitespace is stripped rather than rejected: it is
  // almost always an accident of copy-paste, and removing it makes the name
  // safe for the shell tooling that may later touch it.
  .trim()
  .min(1, 'Filename is required')
  .max(MAX_FILENAME_LENGTH, `Filename must be at most ${MAX_FILENAME_LENGTH} characters`)
  .refine((v) => !v.includes('\0'), 'Filename must not contain null bytes')
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\x00-\x1f\x7f]/.test(v), 'Filename must not contain control characters')
  .refine((v) => !/[/\\]/.test(v), 'Filename must not contain path separators')
  .refine((v) => v !== '.' && v !== '..', 'Filename is reserved')
  .refine((v) => !v.includes('..'), 'Filename must not contain consecutive periods')
  .refine((v) => !v.startsWith('.'), 'Filename must not begin with a period')
  .refine((v) => !v.startsWith('-'), 'Filename must not begin with a hyphen')
  .refine((v) => !v.endsWith('.'), 'Filename must not end with a period')
  .refine(
    (v) => !(RESERVED_FILENAMES as readonly string[]).includes(v.toLowerCase()),
    'This filename is reserved',
  )
  .refine(
    (v) => !(WINDOWS_RESERVED_BASENAMES as readonly string[]).includes(baseNameOf(v)),
    'This filename is reserved by the operating system',
  )
  .refine(
    (v) => !extensionSegmentsOf(v).some(isBlockedExtension),
    'This file extension is not allowed',
  )
  .refine(
    (v) => isAllowedExtension(extensionOf(v)),
    'Files must have a supported extension, such as .pdf, .png or .txt',
  );

export const mimeTypeSchema = z.enum(ALLOWED_MIME_TYPES, {
  errorMap: () => ({ message: 'This file type is not supported' }),
});

export const fileSizeSchema = z
  .number()
  .int('Size must be an integer number of bytes')
  .min(MIN_FILE_SIZE_BYTES, 'Empty files cannot be uploaded')
  .max(MAX_FILE_SIZE_BYTES, `Files must be smaller than ${MAX_FILE_SIZE_BYTES} bytes`);

/** Step 1 of the upload flow: reserve a slot and ask for an upload ticket. */
export const createUploadRequestSchema = z
  .object({
    filename: filenameSchema,
    contentType: mimeTypeSchema,
    /** Declared size. Verified against the stored object before the file goes READY. */
    size: fileSizeSchema,
    visibility: z.enum(FILE_VISIBILITY).default('PRIVATE'),
    /** Where to file it. Omitted means the top of the tree. */
    folderId: folderRefSchema.optional(),
  })
  .superRefine((value, ctx) => {
    // The extension and the declared type must agree. Neither is trusted on its
    // own — the bytes settle the question later — but a request where the two
    // disagree is either a mistake or an attempt, and both are worth refusing
    // before a single byte is transferred.
    const permitted = EXTENSIONS_BY_MIME[value.contentType as AllowedMimeType] ?? [];
    if (!permitted.includes(extensionOf(value.filename))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['filename'],
        message: `A ${value.contentType} file must end in ${permitted.map((e) => `.${e}`).join(' or ')}`,
      });
    }
  });
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

/** Step 3 of the upload flow: tell the API the object has been written. */
export const completeUploadRequestSchema = z.object({
  /** Optional client-computed integrity check, compared against storage. */
  checksumSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Checksum must be a hex-encoded SHA-256 digest')
    .optional(),
});
export type CompleteUploadRequest = z.infer<typeof completeUploadRequestSchema>;

export const FILE_SORT_FIELDS = ['createdAt', 'size', 'filename'] as const;
export type FileSortField = (typeof FILE_SORT_FIELDS)[number];

export const listFilesQuerySchema = paginationQuerySchema.extend({
  /**
   * Which folder to look in. Omitted means every folder.
   *
   * The dashboard sends `root` for its default view and a folder id when you
   * step into one. A search deliberately drops the scope and looks everywhere,
   * because someone searching has stopped caring where they filed it.
   */
  folderId: folderRefSchema.optional(),
  /** Case-insensitive substring match against the original filename. */
  q: z.string().trim().max(MAX_FILENAME_LENGTH).optional(),
  visibility: z.enum(FILE_VISIBILITY).optional(),
  sortBy: z.enum(FILE_SORT_FIELDS).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;

export const renameFileSchema = z.object({ filename: filenameSchema });

export const updateFileRequestSchema = z
  .object({
    filename: filenameSchema.optional(),
    visibility: z.enum(FILE_VISIBILITY).optional(),
    /** Moves the file. `root` lifts it to the top of the tree. */
    folderId: folderRefSchema.optional(),
    /**
     * When turning a file public again, issue a fresh token so links shared
     * during a previous public period stay dead.
     */
    rotateShareToken: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.filename !== undefined ||
      v.visibility !== undefined ||
      v.folderId !== undefined ||
      v.rotateShareToken === true,
    'At least one field must be provided',
  );
export type UpdateFileRequest = z.infer<typeof updateFileRequestSchema>;

/**
 * One navigable operation on a resource.
 *
 * Microsoft's guide devotes a section to HATEOAS and notes there is no
 * general-purpose standard for expressing it, so this is one choice: a map
 * keyed by relation rather than their example's array, because a client written
 * in TypeScript reads `links.download.href` far more naturally than it searches
 * a list for `rel === 'download'`.
 *
 * Hrefs are relative. The API does not know the host a client reached it on,
 * and guessing one from a request header is how absolute links end up pointing
 * at an attacker's domain.
 */
export interface ResourceLink {
  href: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
}

/** Relations a file may advertise. Which are present depends on its state. */
export interface FileLinks {
  self: ResourceLink;
  update: ResourceLink;
  delete: ResourceLink;
  download: ResourceLink;
  downloadUrl: ResourceLink;
  /** Only for raster images, which are the only types served inline. */
  preview?: ResourceLink;
  /** Only while the file is public. */
  share?: ResourceLink;
}

export interface ShareLink {
  /** Identifies the share itself, for changing its role or revoking it. */
  id: string;
  token: string;
  /** Absolute URL a recipient can open in a browser. */
  url: string;
  role: ShareRole;
  expiresAt: string | null;
}

/** A file as its owner sees it. */
export interface FileResource {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  visibility: FileVisibility;
  status: FileStatus;
  /** Which folder it sits in. Null means the top of the tree. */
  folderId: string | null;
  checksumSha256: string | null;
  share: ShareLink | null;
  /** What can be done with this file next, without the client knowing the URI scheme. */
  links: FileLinks;
  createdAt: string;
  updatedAt: string;
}

/** A file as an anonymous recipient of a share link sees it. */
export interface PublicFileResource {
  filename: string;
  contentType: string;
  size: number;
  createdAt: string;
  /** Display name of the owner, when they set one. Never their email. */
  ownerDisplayName: string | null;
  links: {
    download: ResourceLink;
    preview?: ResourceLink;
    report: ResourceLink;
  };
}

/** The text inside a small text file, and whether it is all of it. */
export interface FileContentResponse {
  content: string;
  contentType: string;
  /** True when the file is longer than the editor is willing to hold. */
  truncated: boolean;
}

export const writeFileContentSchema = z.object({
  // Length is bounded again on the server in bytes; this is the cheap check.
  content: z.string().max(MAX_EDITABLE_BYTES),
});
export type WriteFileContentRequest = z.infer<typeof writeFileContentSchema>;

/** The instructions a browser needs to send bytes straight to object storage. */
export interface UploadTicket {
  /** Always POST — the presigned policy carries a server-enforced size limit. */
  method: 'POST';
  url: string;
  /** Form fields that must precede the `file` field, in this order. */
  fields: Record<string, string>;
  /** Name of the multipart field carrying the bytes. */
  fileFieldName: 'file';
  expiresAt: string;
  maxSizeBytes: number;
}

/**
 * A ready-to-use download URL.
 *
 * Returned as JSON rather than as a redirect because a browser navigation
 * cannot carry an `Authorization` header — a single-page client has to fetch
 * the URL with its token and then send the browser there.
 */
export interface DownloadUrlResponse {
  url: string;
  filename: string;
  expiresAt: string;
}

/** A short-lived URL for an <img> tag. Only ever issued for raster images. */
export interface PreviewUrlResponse {
  url: string;
  contentType: string;
  expiresAt: string;
}

export interface CreateUploadResponse {
  file: FileResource;
  upload: UploadTicket;
}
