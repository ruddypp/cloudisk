import { z } from 'zod';
import {
  ALLOWED_MIME_TYPES,
  BLOCKED_FILE_EXTENSIONS,
  MAX_FILENAME_LENGTH,
  MAX_FILE_SIZE_BYTES,
  MIN_FILE_SIZE_BYTES,
} from './constants.js';
import { paginationQuerySchema } from './pagination.js';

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
 * The original filename is display metadata only — it never becomes a storage
 * key or a filesystem path. It is still validated strictly because it is echoed
 * back into HTTP headers and written to users' disks on download.
 */
export const filenameSchema = z
  .string()
  .trim()
  .min(1, 'Filename is required')
  .max(MAX_FILENAME_LENGTH, `Filename must be at most ${MAX_FILENAME_LENGTH} characters`)
  .refine((v) => !v.includes('\0'), 'Filename must not contain null bytes')
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\x00-\x1f\x7f]/.test(v), 'Filename must not contain control characters')
  .refine((v) => !/[/\\]/.test(v), 'Filename must not contain path separators')
  .refine((v) => v !== '.' && v !== '..', 'Filename is reserved')
  .refine(
    (v) => !(BLOCKED_FILE_EXTENSIONS as readonly string[]).includes(extensionOf(v)),
    'This file extension is not allowed',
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
export const createUploadRequestSchema = z.object({
  filename: filenameSchema,
  contentType: mimeTypeSchema,
  /** Declared size. Verified against the stored object before the file goes READY. */
  size: fileSizeSchema,
  visibility: z.enum(FILE_VISIBILITY).default('PRIVATE'),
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
  /** Case-insensitive substring match against the original filename. */
  q: z.string().trim().max(MAX_FILENAME_LENGTH).optional(),
  visibility: z.enum(FILE_VISIBILITY).optional(),
  sortBy: z.enum(FILE_SORT_FIELDS).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;

export const updateFileRequestSchema = z
  .object({
    filename: filenameSchema.optional(),
    visibility: z.enum(FILE_VISIBILITY).optional(),
    /**
     * When turning a file public again, issue a fresh token so links shared
     * during a previous public period stay dead.
     */
    rotateShareToken: z.boolean().optional(),
  })
  .refine(
    (v) => v.filename !== undefined || v.visibility !== undefined || v.rotateShareToken === true,
    'At least one field must be provided',
  );
export type UpdateFileRequest = z.infer<typeof updateFileRequestSchema>;

export interface ShareLink {
  token: string;
  /** Absolute URL a recipient can open in a browser. */
  url: string;
}

/** A file as its owner sees it. */
export interface FileResource {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  visibility: FileVisibility;
  status: FileStatus;
  checksumSha256: string | null;
  share: ShareLink | null;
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
}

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
