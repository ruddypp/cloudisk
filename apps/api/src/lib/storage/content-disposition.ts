/**
 * Builds a `Content-Disposition` header value that is safe for a filename the
 * user chose.
 *
 * Two independent problems are handled here. Header injection: a filename could
 * contain quotes, CR or LF and split the response header. Non-ASCII names: the
 * quoted form is ASCII-only, so RFC 5987's `filename*` carries the real name and
 * the plain `filename` remains as a fallback for old clients.
 */

const ASCII_FALLBACK_REPLACEMENT = '_';

function toAsciiFallback(filename: string): string {
  const ascii = filename
    .replace(/[^\x20-\x7e]/g, ASCII_FALLBACK_REPLACEMENT)
    .replace(/["\\]/g, ASCII_FALLBACK_REPLACEMENT);
  return ascii.length > 0 ? ascii : 'download';
}

function toRfc5987(filename: string): string {
  return encodeURIComponent(filename)
    .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%(7C|60|5E)/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function buildAttachmentDisposition(filename: string): string {
  return `attachment; filename="${toAsciiFallback(filename)}"; filename*=UTF-8''${toRfc5987(filename)}`;
}
