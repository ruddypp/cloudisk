import { z } from 'zod';
import type { ShareLink } from './files';

/**
 * Folders.
 *
 * "Organize them in their personal dashboard" is the part of the brief that
 * asks for this: search and sort help you find a file you remember, but only a
 * place to put things lets you decide where it lives before you forget.
 */

export const MAX_FOLDER_NAME_LENGTH = 255;

/**
 * How deep the tree may go.
 *
 * A limit exists so that recursive queries have a bound and a deliberately
 * deep tree cannot be used to make them expensive. Twenty is far past what
 * anyone organises by hand.
 */
export const MAX_FOLDER_DEPTH = 20;

/**
 * The name of a folder.
 *
 * Looser than a filename — there is no extension to police and nothing is ever
 * written to a filesystem under this name — but the same structural hazards
 * apply, because it is rendered in a breadcrumb and returned in a path.
 */
export const folderNameSchema = z
  .string()
  .trim()
  .min(1, 'Folder name is required')
  .max(MAX_FOLDER_NAME_LENGTH, `Folder name must be at most ${MAX_FOLDER_NAME_LENGTH} characters`)
  .refine((v) => !v.includes('\0'), 'Folder name must not contain null bytes')
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\x00-\x1f\x7f]/.test(v), 'Folder name must not contain control characters')
  .refine((v) => !/[/\\]/.test(v), 'Folder name must not contain slashes')
  .refine((v) => v !== '.' && v !== '..', 'That name is reserved');

/**
 * Where a folder sits, or where a file is filed.
 *
 * `root` is a literal alias for the top of the tree rather than an id, because
 * the top is not a row — there is nothing to address. Google Drive's own API
 * uses the same alias for the same reason.
 */
export const FOLDER_ROOT = 'root' as const;

export const folderRefSchema = z.union([z.literal(FOLDER_ROOT), z.string().uuid()]);
export type FolderRef = z.infer<typeof folderRefSchema>;

/** Resolves the wire form to what the database stores: null for the top. */
export function toFolderId(ref: FolderRef | undefined): string | null | undefined {
  if (ref === undefined) return undefined;
  return ref === FOLDER_ROOT ? null : ref;
}

export const createFolderRequestSchema = z.object({
  name: folderNameSchema,
  /** Omitted means the top of the tree. */
  parentId: folderRefSchema.optional(),
});
export type CreateFolderRequest = z.infer<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z
  .object({
    name: folderNameSchema.optional(),
    /** Moves the folder. `root` lifts it to the top. */
    parentId: folderRefSchema.optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.parentId !== undefined,
    'At least one field must be provided',
  );
export type UpdateFolderRequest = z.infer<typeof updateFolderRequestSchema>;

export const folderIdParamsSchema = z.object({
  folderId: z.string().uuid('Not a valid folder id'),
});

export const listFoldersQuerySchema = z.object({
  /** Whose children to list. Omitted means the top of the tree. */
  parentId: folderRefSchema.optional(),
});
export type ListFoldersQuery = z.infer<typeof listFoldersQuerySchema>;

/** One step of a breadcrumb, oldest ancestor first. */
export interface FolderCrumb {
  id: string;
  name: string;
}

export interface FolderResource {
  id: string;
  name: string;
  parentId: string | null;
  /** Direct children only — enough to show "empty" without a second request. */
  itemCount: number;
  /** The live link to this folder, when its owner has made one. */
  share: ShareLink | null;
  createdAt: string;
  updatedAt: string;
}

/** What the dashboard needs to draw one place in the tree. */
export interface FolderContents {
  /** Null when looking at the top of the tree, which is not a row. */
  folder: FolderResource | null;
  /** Ancestors, outermost first, for a breadcrumb. Empty at the top. */
  path: FolderCrumb[];
  folders: FolderResource[];
}
