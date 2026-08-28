import type { Folder, PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  MAX_FOLDER_DEPTH,
  toFolderId,
  type CreateFolderRequest,
  type FolderContents,
  type FolderRef,
  type FolderResource,
  type UpdateFolderRequest,
} from '@sfs/contracts';
import { BadRequestError, ConflictError, NotFoundError } from '../../lib/errors.js';
import { SharesService } from '../shares/shares.service.js';
import { toFolderResource } from './folders.mapper.js';
import { FoldersRepository, type FolderWithCount } from './folders.repository.js';

/**
 * Folders, and the rules that keep the tree a tree.
 *
 * Two of them do the real work. A folder may not be moved inside itself or any
 * of its own descendants — that would detach the whole branch from the top and
 * make it unreachable while leaving every row intact. And the tree has a depth
 * limit, so a recursive query always terminates in a bounded number of steps.
 */
export class FoldersService {
  private readonly repository: FoldersRepository;
  private readonly shares: SharesService;

  constructor(db: PrismaClient) {
    this.repository = new FoldersRepository(db);
    this.shares = new SharesService(db);
  }

  async create(ownerId: string, input: CreateFolderRequest): Promise<FolderResource> {
    const parentId = await this.resolveParent(ownerId, input.parentId);

    const depth = await this.repository.depthOf(ownerId, parentId);
    if (depth + 1 > MAX_FOLDER_DEPTH) {
      throw new BadRequestError(
        ERROR_CODES.FOLDER_TOO_DEEP,
        `Folders can be nested ${MAX_FOLDER_DEPTH} levels deep`,
      );
    }

    const folder = await this.repository.create({ ownerId, name: input.name.trim(), parentId });
    return toFolderResource(folder, 0);
  }

  /**
   * Everything the dashboard needs to draw one place in the tree: where you
   * are, how you got there, and the folders in front of you.
   *
   * The files are fetched separately because they are paginated and these are
   * not — a folder with two hundred children is a filing mistake, a folder with
   * two hundred files is Tuesday.
   */
  async contentsOf(ownerId: string, ref: FolderRef | undefined): Promise<FolderContents> {
    const folderId = await this.resolveParent(ownerId, ref);

    const [children, path, folder] = await Promise.all([
      this.repository.listChildren(ownerId, folderId),
      folderId === null ? Promise.resolve([]) : this.repository.ancestorsOf(ownerId, folderId),
      folderId === null ? Promise.resolve(null) : this.repository.findOwned(ownerId, folderId),
    ]);

    // One query for every link on this screen: the folder itself and each
    // child. A lookup per row would be a query per row.
    const links = await this.shares.linksForFolders(
      ownerId,
      [...(folderId ? [folderId] : []), ...children.map((child) => child.id)],
    );

    return {
      folder: folder ? toFolderResource(folder, 0, links.get(folder.id) ?? null) : null,
      // The last crumb is the folder itself; a breadcrumb wants the way in.
      path: path.slice(0, -1),
      folders: children.map((child) =>
        toFolderResource(
          child,
          child._count.children + child._count.files,
          links.get(child.id) ?? null,
        ),
      ),
    };
  }

  /** Whether a folder is still there — used when restoring a file into one. */
  async exists(ownerId: string, folderId: string): Promise<boolean> {
    return Boolean(await this.repository.findOwned(ownerId, folderId));
  }

  async update(
    ownerId: string,
    folderId: string,
    input: UpdateFolderRequest,
  ): Promise<FolderResource> {
    const folder = await this.requireOwned(ownerId, folderId);

    const data: { name?: string; parentId?: string | null } = {};
    if (input.name !== undefined) data.name = input.name.trim();

    if (input.parentId !== undefined) {
      const parentId = await this.resolveParent(ownerId, input.parentId);
      await this.assertMoveIsLegal(ownerId, folder, parentId);
      data.parentId = parentId;
    }

    await this.repository.update(ownerId, folderId, data);
    const updated = await this.requireOwned(ownerId, folderId);
    const links = await this.shares.linksForFolders(ownerId, [folderId]);
    return toFolderResource(updated, 0, links.get(folderId) ?? null);
  }

  /**
   * Deletes a folder and everything inside it.
   *
   * Recursive rather than refusing a non-empty folder: someone deleting a
   * folder means the contents too, and making them empty it by hand first is
   * busywork that ends in the same place. The objects are removed from storage
   * by the maintenance worker, exactly as for a file deleted on its own.
   */
  async remove(ownerId: string, folderId: string): Promise<{ folders: number; files: number }> {
    await this.requireOwned(ownerId, folderId);

    const ids = await this.repository.subtreeIds(ownerId, folderId);
    const { files } = await this.repository.softDeleteSubtree(ownerId, ids);

    return { folders: ids.length, files };
  }

  /**
   * Turns a folder reference from the wire into a database value.
   *
   * `root` and an absent value both mean the top of the tree, which is null.
   * Anything else must be a folder this user owns — checked here, once, so no
   * caller can file something into a stranger's folder.
   */
  async resolveParent(ownerId: string, ref: FolderRef | undefined): Promise<string | null> {
    const folderId = toFolderId(ref);
    if (folderId === undefined || folderId === null) return null;

    await this.requireOwned(ownerId, folderId);
    return folderId;
  }

  private async requireOwned(ownerId: string, folderId: string): Promise<Folder> {
    const folder = await this.repository.findOwned(ownerId, folderId);
    if (!folder) {
      // Same answer for a folder that does not exist and one belonging to
      // somebody else, for the same reason as files.
      throw new NotFoundError(ERROR_CODES.FOLDER_NOT_FOUND, 'Folder not found');
    }
    return folder;
  }

  /** Refuses a move that would detach a branch or bury it too deep. */
  private async assertMoveIsLegal(
    ownerId: string,
    folder: Folder,
    parentId: string | null,
  ): Promise<void> {
    if (parentId === folder.id) {
      throw new ConflictError(
        ERROR_CODES.FOLDER_CYCLE,
        'A folder cannot be moved inside itself',
        { folderId: folder.id },
      );
    }

    if (parentId !== null) {
      const subtree = await this.repository.subtreeIds(ownerId, folder.id);
      if (subtree.includes(parentId)) {
        throw new ConflictError(
          ERROR_CODES.FOLDER_CYCLE,
          'A folder cannot be moved inside one of its own folders',
          { folderId: folder.id, parentId },
        );
      }
    }

    // The branch keeps its own height as it moves, so the check is on the
    // deepest leaf beneath it, not on the folder alone.
    const [parentDepth, ownHeight] = await Promise.all([
      this.repository.depthOf(ownerId, parentId),
      this.heightOf(ownerId, folder.id),
    ]);

    if (parentDepth + 1 + ownHeight > MAX_FOLDER_DEPTH) {
      throw new BadRequestError(
        ERROR_CODES.FOLDER_TOO_DEEP,
        `That move would nest folders more than ${MAX_FOLDER_DEPTH} levels deep`,
      );
    }
  }

  /** How many levels lie beneath a folder. A folder with no children is 0. */
  private async heightOf(ownerId: string, folderId: string): Promise<number> {
    const ids = await this.repository.subtreeIds(ownerId, folderId);
    const depths = await Promise.all(ids.map((id) => this.repository.depthOf(ownerId, id)));
    const own = await this.repository.depthOf(ownerId, folderId);
    return Math.max(...depths, own) - own;
  }
}

export type { FolderWithCount };
