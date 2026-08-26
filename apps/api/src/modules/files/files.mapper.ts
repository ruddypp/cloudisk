import type { File, User } from '@prisma/client';
import {
  isPreviewableMimeType,
  type FileLinks,
  type FileResource,
  type PublicFileResource,
  type ShareLink,
} from '@sfs/contracts';
import { env } from '../../config/env.js';

/** Where the versioned API lives. Kept here so links and routes cannot drift. */
const API_ROOT = '/api/v1';

/**
 * The single place a database row becomes an API payload.
 *
 * Two things are centralised here on purpose. `BigInt` is converted to a JSON
 * number exactly once — `size` is `int8` in Postgres so it stays correct past
 * 2 GB, but `JSON.stringify` throws on a BigInt, and scattering conversions
 * would eventually miss one. And share URLs are built from configuration rather
 * than from a request header, so a `Host` header a client controls can never
 * end up inside a link the owner then sends to someone else.
 */

export function buildShareUrl(token: string): string {
  return `${env.WEB_APP_URL.replace(/\/+$/, '')}/s/${token}`;
}

function toShareLink(file: File): ShareLink | null {
  if (file.visibility !== 'PUBLIC' || !file.shareToken) return null;
  return { token: file.shareToken, url: buildShareUrl(file.shareToken) };
}

/**
 * The operations available on a file, given the state it is in.
 *
 * Building these from the row rather than from a fixed template is what makes
 * them worth sending: a text file advertises no preview, a private file
 * advertises no share, and a client can drive its interface off what is present
 * instead of re-deriving the same rules the server already applied.
 */
function toFileLinks(file: File): FileLinks {
  const base = `${API_ROOT}/files/${file.id}`;

  const links: FileLinks = {
    self: { href: base, method: 'GET' },
    update: { href: base, method: 'PATCH' },
    delete: { href: base, method: 'DELETE' },
    download: { href: `${base}/download`, method: 'GET' },
    downloadUrl: { href: `${base}/download-url`, method: 'GET' },
  };

  if (isPreviewableMimeType(file.contentType)) {
    links.preview = { href: `${base}/preview-url`, method: 'GET' };
  }

  if (file.visibility === 'PUBLIC' && file.shareToken) {
    links.share = { href: `${API_ROOT}/shares/${file.shareToken}`, method: 'GET' };
  }

  return links;
}

export function toFileResource(file: File): FileResource {
  return {
    id: file.id,
    filename: file.originalName,
    contentType: file.contentType,
    size: Number(file.size),
    visibility: file.visibility,
    status: file.status,
    checksumSha256: file.checksumSha256,
    share: toShareLink(file),
    links: toFileLinks(file),
    createdAt: file.createdAt.toISOString(),
    updatedAt: file.updatedAt.toISOString(),
  };
}

/**
 * The anonymous view of a shared file.
 *
 * Built as its own shape rather than by deleting keys from `FileResource`,
 * because an allowlist cannot leak a field that is added later. Notably absent:
 * the file id, the owner's id, the owner's email, and the storage key.
 */
export function toPublicFileResource(
  file: File,
  owner: Pick<User, 'displayName'>,
  token: string,
): PublicFileResource {
  const base = `${API_ROOT}/shares/${token}`;

  return {
    filename: file.originalName,
    contentType: file.contentType,
    size: Number(file.size),
    createdAt: file.createdAt.toISOString(),
    ownerDisplayName: owner.displayName,
    links: {
      download: { href: `${base}/download`, method: 'GET' },
      ...(isPreviewableMimeType(file.contentType)
        ? { preview: { href: `${base}/preview`, method: 'GET' as const } }
        : {}),
      // OWASP asks that a file-sharing service let people report illegal or
      // abusive content. Advertising it here means a recipient never has to go
      // looking for it.
      report: { href: `${base}/reports`, method: 'POST' },
    },
  };
}
