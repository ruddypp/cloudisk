import type { Folder, Prisma, PrismaClient } from '@prisma/client';
import type { FolderCrumb } from '@sfs/contracts';

/**
 * Every database access for folders.
 *
 * Like the files repository, `ownerId` is a required parameter on every method
 * rather than an optional filter, so a caller cannot express "find this folder"
 * without saying whose it must be.
 *
 * Two questions need the tree walked, and both are asked of Postgres with a
 * recursive CTE rather than answered by repeated round trips: what are this
 * folder's ancestors, and what lies beneath it. Doing either in application
 * code would mean a query per level, and would race with a concurrent move.
 */

const notDeleted = { deletedAt: null } as const;

export interface FolderWithCount extends Folder {
  _count: { children: number; files: number };
}

export class FoldersRepository {
  constructor(private readonly db: PrismaClient) {}

  create(input: { ownerId: string; name: string; parentId: string | null }): Promise<Folder> {
    return this.db.folder.create({ data: input });
  }

  /** A folder the caller owns. Null for everyone else's, and for one deleted. */
  findOwned(ownerId: string, folderId: string): Promise<Folder | null> {
    return this.db.folder.findFirst({ where: { id: folderId, ownerId, ...notDeleted } });
  }

  /** The direct children of one folder, or of the top of the tree. */
  listChildren(ownerId: string, parentId: string | null): Promise<FolderWithCount[]> {
    return this.db.folder.findMany({
      where: { ownerId, parentId, ...notDeleted },
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: {
            children: { where: { deletedAt: null } },
            files: { where: { deletedAt: null, status: 'READY' } },
          },
        },
      },
    });
  }

  update(
    ownerId: string,
    folderId: string,
    data: { name?: string; parentId?: string | null },
  ): Promise<Prisma.BatchPayload> {
    // `updateMany` so the ownership predicate lives in the statement rather
    // than in a read that precedes it.
    return this.db.folder.updateMany({ where: { id: folderId, ownerId, ...notDeleted }, data });
  }

  /**
   * The chain from the top of the tree down to this folder, inclusive.
   *
   * Ordered outermost first, which is the order a breadcrumb reads. Bounded by
   * `MAX_FOLDER_DEPTH` at the service, and by the cycle check on every move —
   * but the query carries its own depth guard as well, because a recursive CTE
   * against a corrupted tree would otherwise not terminate.
   */
  async ancestorsOf(ownerId: string, folderId: string): Promise<FolderCrumb[]> {
    const rows = await this.db.$queryRaw<Array<{ id: string; name: string; depth: number }>>`
      WITH RECURSIVE ancestry AS (
        SELECT id, name, parent_id, 0 AS depth
        FROM folders
        WHERE id = ${folderId}::uuid
          AND owner_id = ${ownerId}::uuid
          AND deleted_at IS NULL

        UNION ALL

        SELECT parent.id, parent.name, parent.parent_id, ancestry.depth + 1
        FROM folders parent
        JOIN ancestry ON parent.id = ancestry.parent_id
        WHERE parent.owner_id = ${ownerId}::uuid
          AND parent.deleted_at IS NULL
          AND ancestry.depth < 64
      )
      SELECT id, name, depth FROM ancestry ORDER BY depth DESC
    `;

    return rows.map((row) => ({ id: row.id, name: row.name }));
  }

  /**
   * This folder and everything beneath it.
   *
   * Used by delete, and by the move check: a folder may not be moved into its
   * own descendant, and asking the database is the only answer that is still
   * true by the time the write lands.
   */
  async subtreeIds(ownerId: string, folderId: string): Promise<string[]> {
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE subtree AS (
        SELECT id, 0 AS depth
        FROM folders
        WHERE id = ${folderId}::uuid
          AND owner_id = ${ownerId}::uuid
          AND deleted_at IS NULL

        UNION ALL

        SELECT child.id, subtree.depth + 1
        FROM folders child
        JOIN subtree ON child.parent_id = subtree.id
        WHERE child.owner_id = ${ownerId}::uuid
          AND child.deleted_at IS NULL
          AND subtree.depth < 64
      )
      SELECT id FROM subtree
    `;

    return rows.map((row) => row.id);
  }

  /** How far below the top a folder sits. The top itself is depth 0. */
  async depthOf(ownerId: string, folderId: string | null): Promise<number> {
    if (folderId === null) return 0;
    const ancestors = await this.ancestorsOf(ownerId, folderId);
    return ancestors.length;
  }

  /**
   * Soft-deletes a whole subtree, and the files in it, in one transaction.
   *
   * Both halves must land together: a folder that disappeared while its files
   * stayed behind would leave them unreachable — no listing would show them,
   * and their share links would still work.
   */
  async softDeleteSubtree(ownerId: string, ids: string[]): Promise<{ files: number }> {
    const deletedAt = new Date();

    return this.db.$transaction(async (tx) => {
      const files = await tx.file.updateMany({
        where: { ownerId, folderId: { in: ids }, ...notDeleted },
        data: { deletedAt, visibility: 'PRIVATE' },
      });

      await tx.folder.updateMany({
        where: { ownerId, id: { in: ids }, ...notDeleted },
        data: { deletedAt },
      });

      /*
        Every link into the subtree dies with it — links to the folders being
        removed, and links to the files inside them. Someone deleting a folder
        means the whole thing is gone; a URL that still resolved to part of it
        would be the opposite of that.
      */
      await tx.share.updateMany({
        where: {
          ownerId,
          revokedAt: null,
          OR: [{ folderId: { in: ids } }, { file: { folderId: { in: ids } } }],
        },
        data: { revokedAt: deletedAt },
      });

      return { files: files.count };
    });
  }
}
