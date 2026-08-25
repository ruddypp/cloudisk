/**
 * Presentation helpers for values the server measured.
 *
 * All of them are deliberately plain: a file listing is scanned, not read, and
 * "2.4 MB" is scanned faster than "2,411,724 bytes".
 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatBytes(bytes: number): string {
  if (bytes < 1) return '0 B';

  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  // One decimal below 100 keeps sizes distinguishable without adding noise.
  const decimals = exponent === 0 ? 0 : value < 100 ? 1 : 0;

  return `${value.toFixed(decimals)} ${UNITS[exponent]}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** Trims a MIME type to the part worth showing in a dense table. */
export function formatContentType(contentType: string): string {
  const subtype = contentType.split('/')[1] ?? contentType;
  return subtype.replace(/^vnd\..*?([^.]+)$/, '$1').replace(/^x-/, '');
}
