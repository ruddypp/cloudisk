import type { Folder, Share } from '@prisma/client';
import type { FolderResource } from '@sfs/contracts';
import { toShareLink } from '../shares/shares.mapper.js';

/**
 * The single place a folder row becomes an API payload.
 *
 * The link is passed in rather than read off the row: a share lives in its own
 * table, and a mapper that went looking for one would issue a query per folder
 * in a listing.
 */
export function toFolderResource(
  folder: Folder,
  itemCount: number,
  share: Share | null = null,
): FolderResource {
  return {
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    itemCount,
    share: toShareLink(share),
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
  };
}
