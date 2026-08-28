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

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Everything a password must contain, in the order it is shown to the person
 * typing one.
 *
 * Held as data rather than as a chain of `.refine()` calls so the sign-up form
 * can tick the rules off live while they type, against exactly the expressions
 * the API will judge them by. A checklist that agrees with the server is worth
 * more than a strength meter that guesses.
 */
export const PASSWORD_RULES = [
  { id: 'length', label: `At least ${PASSWORD_MIN_LENGTH} characters`, test: /.{8,}/ },
  { id: 'lowercase', label: 'A lowercase letter', test: /[a-z]/ },
  { id: 'uppercase', label: 'An uppercase letter', test: /[A-Z]/ },
  { id: 'symbol', label: 'A symbol, like ! ? @ or -', test: /[^A-Za-z0-9]/ },
] as const;

/** How long a one-time email code stays usable. */
export const VERIFICATION_CODE_LENGTH = 6;
export const VERIFICATION_CODE_TTL_SECONDS = 10 * 60;
/** Wrong guesses allowed before a code is burned and a new one is required. */
export const VERIFICATION_MAX_ATTEMPTS = 5;
/** Quiet period between two sends of a code to the same address. */
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;

/** An avatar is a small square image, and is capped far below a normal upload. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AvatarMimeType = (typeof AVATAR_MIME_TYPES)[number];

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

/**
 * How a file can be shown, if at all.
 *
 * Opening a file is not one behaviour, it is five, and each carries a different
 * risk. Naming them here means the decision is made once, from the type the
 * server established by reading the bytes, and every surface — the viewer, the
 * share page, the API's own guards — asks the same question of the same list.
 *
 *   `image`  decoded by <img>: pixels, no scripting context, served inline
 *   `video`  and `audio`: decoded by a media element, same reasoning
 *   `pdf`    rendered by the browser's own viewer, in an iframe pointed at the
 *            storage origin — never at this app's, so a PDF that does run
 *            script has no cookie, no session and no DOM of ours to touch
 *   `text`   never served as a document at all: the bytes are fetched and put
 *            into an element as text, which cannot execute whatever they are
 *   `none`   everything else — archives, Office documents — download only
 */
export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none';

/** Text types small enough and plain enough to open, and to edit in place. */
export const EDITABLE_MIME_TYPES = [
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
] as const;

export type EditableMimeType = (typeof EDITABLE_MIME_TYPES)[number];

/** Beyond this, a text file is opened by downloading it rather than in a box. */
export const MAX_EDITABLE_BYTES = 1024 * 1024;

const VIDEO_PREVIEW_TYPES = ['video/mp4', 'video/webm'] as const;
const AUDIO_PREVIEW_TYPES = ['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4'] as const;

export function previewKindOf(contentType: string): PreviewKind {
  if (isPreviewableMimeType(contentType)) return 'image';
  if ((VIDEO_PREVIEW_TYPES as readonly string[]).includes(contentType)) return 'video';
  if ((AUDIO_PREVIEW_TYPES as readonly string[]).includes(contentType)) return 'audio';
  if (contentType === 'application/pdf') return 'pdf';
  if ((EDITABLE_MIME_TYPES as readonly string[]).includes(contentType)) return 'text';
  return 'none';
}

/**
 * The kinds a browser may be handed directly, as opposed to made to download.
 *
 * A browser decodes an image, a video and an audio track into media and
 * nothing else; a PDF goes to its own sandboxed viewer, pointed at the storage
 * origin rather than ours, so a PDF that does execute script finds no session
 * of ours there. Text is deliberately absent: it is read as text and put into
 * an element, never served as a document, because a file whose bytes are HTML
 * must not be handed to a browser to interpret.
 *
 * It lives here because two routes answer this question — the owner's preview
 * and a share link's — and they disagreed. A shared video was refused a
 * preview while the same video played for its owner, so a demo of the feature
 * showed a broken picture.
 */
export const INLINE_PREVIEW_KINDS = ['image', 'video', 'audio', 'pdf'] as const;

export function canPreviewInline(contentType: string): boolean {
  return (INLINE_PREVIEW_KINDS as readonly PreviewKind[]).includes(previewKindOf(contentType));
}

export function isEditableMimeType(value: string): value is EditableMimeType {
  return (EDITABLE_MIME_TYPES as readonly string[]).includes(value);
}

export function isAllowedMimeType(value: string): value is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * The extension each accepted type is allowed to carry.
 *
 * The OWASP File Upload Cheat Sheet opens with "list allowed extensions" — an
 * allowlist of extensions is its first principle, separate from validating the
 * type. This map is that allowlist, and it does a second job: it ties the two
 * together, so `report.pdf` cannot be declared as `image/png`.
 */
export const EXTENSIONS_BY_MIME: Record<AllowedMimeType, readonly string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
  'image/bmp': ['bmp'],
  'image/tiff': ['tif', 'tiff'],

  'application/pdf': ['pdf'],
  'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.ms-excel': ['xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.ms-powerpoint': ['ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/vnd.oasis.opendocument.text': ['odt'],
  'application/vnd.oasis.opendocument.spreadsheet': ['ods'],
  'application/rtf': ['rtf'],

  'text/plain': ['txt', 'log'],
  'text/csv': ['csv'],
  'text/markdown': ['md', 'markdown'],
  'application/json': ['json'],
  'application/xml': ['xml'],

  'application/zip': ['zip'],
  'application/x-tar': ['tar'],
  'application/gzip': ['gz', 'tgz'],
  'application/x-7z-compressed': ['7z'],
  'application/vnd.rar': ['rar'],

  'audio/mpeg': ['mp3'],
  'audio/ogg': ['ogg', 'oga'],
  'audio/wav': ['wav'],
  'audio/flac': ['flac'],
  'audio/mp4': ['m4a'],

  'video/mp4': ['mp4'],
  'video/webm': ['webm'],
  'video/quicktime': ['mov'],
  'video/x-matroska': ['mkv'],
};

/** Every extension this service will store, flattened. */
export const ALLOWED_FILE_EXTENSIONS: readonly string[] = Object.freeze(
  Array.from(new Set(Object.values(EXTENSIONS_BY_MIME).flat())).sort(),
);

export function isAllowedExtension(extension: string): boolean {
  return ALLOWED_FILE_EXTENSIONS.includes(extension);
}

export function extensionsFor(mimeType: AllowedMimeType): readonly string[] {
  return EXTENSIONS_BY_MIME[mimeType];
}

/**
 * Extensions refused wherever they appear in a filename.
 *
 * The allowlist above already decides what is stored, so this is the second
 * layer OWASP asks for rather than the primary control. It exists to catch the
 * double-extension trick the cheat sheet names first — `shell.php.jpg` passes
 * an allowlist that only inspects the final extension, and fails here because
 * *every* dot-separated segment is checked.
 *
 * The web-executable entries are the ones the Input Validation Cheat Sheet
 * lists by name: asp, aspx, css, swf, xhtml, rhtml, shtml, jsp, js, pl, php,
 * cgi.
 */
export const BLOCKED_FILE_EXTENSIONS = [
  // Native executables and installers
  'exe', 'com', 'bat', 'cmd', 'msi', 'scr', 'cpl', 'dll', 'sys', 'pif',
  'jar', 'app', 'dmg', 'deb', 'rpm', 'apk', 'msix', 'appx',
  // Shells and scripting
  'sh', 'bash', 'zsh', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'mjs', 'cjs', 'jse',
  'wsf', 'wsh', 'lnk', 'reg', 'hta',
  // Server-executable
  'php', 'php3', 'php4', 'php5', 'php7', 'phtml', 'phar',
  'asp', 'aspx', 'ashx', 'asmx', 'jsp', 'jspx', 'cgi', 'pl', 'py', 'rb', 'erb',
  'rhtml', 'shtml', 'cfm', 'cfml',
  // Server configuration
  'htaccess', 'htpasswd', 'config', 'ini',
  // Rendered in a browser, so a stored-XSS vector
  'html', 'htm', 'xhtml', 'svg', 'xht', 'mhtml', 'css', 'swf',
] as const;

/**
 * Filenames refused outright, whatever their extension resolves to.
 *
 * `crossdomain.xml` and `clientaccesspolicy.xml` are named in the Input
 * Validation Cheat Sheet: served from a host with authentication, they grant
 * cross-domain reads. `.htaccess`, `.htpasswd` and `web.config` change server
 * behaviour for a whole directory.
 */
export const RESERVED_FILENAMES = [
  'crossdomain.xml',
  'clientaccesspolicy.xml',
  '.htaccess',
  '.htpasswd',
  'web.config',
  '.ds_store',
  'desktop.ini',
] as const;

/**
 * Windows device names, which are reserved at every directory level and with
 * any extension. A file called `CON.png` cannot be written on Windows, and a
 * filename that can never be saved is not a filename worth accepting.
 */
export const WINDOWS_RESERVED_BASENAMES = [
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
] as const;
