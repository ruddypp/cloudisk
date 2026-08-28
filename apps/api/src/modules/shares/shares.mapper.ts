import type { File, Folder, Share } from '@prisma/client';
import {
  isPreviewableMimeType,
  type ShareLink,
  type ShareResource,
  type SharedFileResource,
  type SharedFolderResource,
} from '@sfs/contracts';
import { env } from '../../config/env.js';

/** Where the versioned API lives. Kept here so links and routes cannot drift. */
const API_ROOT = '/api/v1';

/**
 * Share URLs are built from configuration, never from a request header.
 *
 * A `Host` a client controls would otherwise end up inside a link the owner
 * then sends to somebody else — which is a phishing page with the owner's own
 * endorsement on it.
 */
export function buildShareUrl(token: string): string {
  return `${env.WEB_APP_URL.replace(/\/+$/, '')}/s/${token}`;
}

export function toShareLink(share: Share | null | undefined): ShareLink | null {
  if (!share) return null;

  return {
    id: share.id,
    token: share.token,
    url: buildShareUrl(share.token),
    role: share.role,
    expiresAt: share.expiresAt?.toISOString() ?? null,
  };
}

export function toShareResource(share: Share): ShareResource {
  return {
    id: share.id,
    token: share.token,
    url: buildShareUrl(share.token),
    role: share.role,
    target: share.fileId ? 'FILE' : 'FOLDER',
    expiresAt: share.expiresAt?.toISOString() ?? null,
    createdAt: share.createdAt.toISOString(),
  };
}

/** The API path a share resolves at, advertised on the resource it belongs to. */
export function shareHref(token: string): string {
  return `${API_ROOT}/shares/${token}`;
}

export function toSharedFile(file: File, token: string): SharedFileResource {
  const base = `/api/v1/shares/${token}/files/${file.id}`;

  return {
    id: file.id,
    filename: file.originalName,
    contentType: file.contentType,
    size: Number(file.size),
    folderId: file.folderId,
    createdAt: file.createdAt.toISOString(),
    updatedAt: file.updatedAt.toISOString(),
    links: {
      download: { href: `${base}/download`, method: 'GET' },
      ...(isPreviewableMimeType(file.contentType)
        ? { preview: { href: `${base}/preview`, method: 'GET' as const } }
        : {}),
    },
  };
}

export function toSharedFolder(folder: Folder, itemCount = 0): SharedFolderResource {
  return {
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    itemCount,
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
  };
}
