/**
 * Values that both the API and the web client must agree on.
 *
 * The client uses them to fail fast and give immediate feedback; the API
 * re-validates every one of them because client-side checks are a UX feature,
 * never a security control.
 */

/** Requirement: support files of at least 100 MB. We allow a comfortable margin. */
export const MAX_FILE_SIZE_BYTES = 512 * 1024 * 1024; // 512 MiB
export const MIN_FILE_SIZE_BYTES = 1;

/** Longest original filename we keep as display metadata. */
export const MAX_FILENAME_LENGTH = 255;

/** How long a client has to finish an upload before the reservation is void. */
export const UPLOAD_TICKET_TTL_SECONDS = 15 * 60;

/** Lifetime of a download URL handed to a browser. Short by design. */
export const DOWNLOAD_URL_TTL_SECONDS = 60;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** Per-user storage budget, enforced before an upload ticket is issued. */
export const DEFAULT_USER_QUOTA_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB

/**
 * Accepted content types.
 *
 * OWASP recommends an allowlist over a denylist: a denylist is a guess about
 * every dangerous type that will ever exist, an allowlist is a statement about
 * the types this product actually supports. A general-purpose storage product
 * would widen this list; the mechanism stays the same either way.
 */
export const ALLOWED_MIME_TYPES = [
  // Images
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/tiff',
  // Documents
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/rtf',
  // Plain text and data
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
  // Archives
  'application/zip',
  'application/x-tar',
  'application/gzip',
  'application/x-7z-compressed',
  'application/vnd.rar',
  // Audio
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/flac',
  'audio/mp4',
  // Video
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/**
 * Types that may be served inline, for thumbnails and previews.
 *
 * Everything else is downloaded as an attachment, which is what keeps an
 * uploaded file from executing in the storage origin. This list is therefore
 * an exception to that rule and is kept as narrow as it can be:
 *
 *   - Raster formats only. A browser decoding these produces pixels; there is
 *     no scripting context in any of them.
 *   - SVG is deliberately absent. It is XML that can carry <script>, so it is
 *     the one image format that is an XSS vector — it is refused at upload and
 *     would never be previewable anyway.
 *   - Previews are rendered through <img>, which never executes a response
 *     regardless of what the bytes turn out to be.
 */
export const PREVIEWABLE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
] as const;

export type PreviewableMimeType = (typeof PREVIEWABLE_MIME_TYPES)[number];

export function isPreviewableMimeType(value: string): value is PreviewableMimeType {
  return (PREVIEWABLE_MIME_TYPES as readonly string[]).includes(value);
}

export function isAllowedMimeType(value: string): value is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * Extensions refused regardless of the declared content type.
 *
 * The allowlist above already rejects these, but filenames are attacker
 * controlled and end up in download headers and on users' disks, so the
 * extension is checked independently of the MIME type.
 */
export const BLOCKED_FILE_EXTENSIONS = [
  'exe',
  'com',
  'bat',
  'cmd',
  'msi',
  'scr',
  'cpl',
  'dll',
  'sys',
  'pif',
  'jar',
  'app',
  'dmg',
  'deb',
  'rpm',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'mjs',
  'cjs',
  'jse',
  'wsf',
  'wsh',
  'php',
  'php3',
  'php4',
  'php5',
  'php7',
  'phtml',
  'phar',
  'asp',
  'aspx',
  'jsp',
  'jspx',
  'cgi',
  'pl',
  'py',
  'rb',
  'htaccess',
  'htpasswd',
  'html',
  'htm',
  'xhtml',
  'shtml',
  'svg', // stored-XSS vectors when rendered inline
] as const;
