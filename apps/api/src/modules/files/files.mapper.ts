import type { File, User } from '@prisma/client';
import type { FileResource, PublicFileResource, ShareLink } from '@sfs/contracts';
import { env } from '../../config/env.js';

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
): PublicFileResource {
  return {
    filename: file.originalName,
    contentType: file.contentType,
    size: Number(file.size),
    createdAt: file.createdAt.toISOString(),
    ownerDisplayName: owner.displayName,
  };
}
