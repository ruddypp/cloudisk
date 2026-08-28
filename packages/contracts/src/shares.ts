import { z } from 'zod';
import type { FolderCrumb } from './folders';
import type { ResourceLink } from './files';
import { shareTokenSchema } from './share';

/**
 * Sharing, as a capability rather than a flag.
 *
 * A share is a row of its own: a random token, a target that is either one file
 * or one folder, and a role that says what the holder of the link may do. That
 * shape is what makes "anyone with the link can edit" expressible at all — a
 * boolean on a file can only ever mean "readable by the world".
 *
 * Two properties are worth stating up front, because they are the whole
 * security model of this feature:
 *
 *   1. A share on a folder reaches everything beneath it, and nothing else.
 *      Every request is checked against the subtree, not against ownership, so
 *      a link to one folder can never address a sibling.
 *   2. A holder of a link is never the owner. They cannot change the share,
 *      create another one, see who owns the files, or reach anything outside
 *      the shared item — whatever their role.
 */

export const SHARE_ROLES = ['VIEW', 'EDIT'] as const;
export type ShareRole = (typeof SHARE_ROLES)[number];

export const SHARE_ROLE_LABELS: Record<ShareRole, string> = {
  VIEW: 'Viewer',
  EDIT: 'Editor',
};

export const SHARE_ROLE_DESCRIPTIONS: Record<ShareRole, string> = {
  VIEW: 'Can open and download',
  EDIT: 'Can upload, rename and delete',
};

export const SHARE_TARGETS = ['FILE', 'FOLDER'] as const;
export type ShareTargetType = (typeof SHARE_TARGETS)[number];

/** A link may be given a life. Nothing here is longer than a year. */
export const MAX_SHARE_LIFETIME_DAYS = 365;

/** A share token, plus the id of something inside the share it addresses. */
export const shareFileParamsSchema = z.object({
  token: shareTokenSchema,
  fileId: z.string().uuid(),
});
export type ShareFileParams = z.infer<typeof shareFileParamsSchema>;

export const shareFolderParamsSchema = z.object({
  token: shareTokenSchema,
  folderId: z.string().uuid(),
});
export type ShareFolderParams = z.infer<typeof shareFolderParamsSchema>;

/** Which folder inside the share to list. Omitted means the shared folder. */
export const shareContentsQuerySchema = z.object({
  folderId: z.string().uuid().optional(),
});
export type ShareContentsQuery = z.infer<typeof shareContentsQuerySchema>;

export const shareIdParamsSchema = z.object({
  shareId: z.string().uuid('Not a valid share id'),
});
export type ShareIdParams = z.infer<typeof shareIdParamsSchema>;

export const createShareRequestSchema = z.object({
  role: z.enum(SHARE_ROLES).default('VIEW'),
  expiresInDays: z.number().int().min(1).max(MAX_SHARE_LIFETIME_DAYS).optional(),
});
export type CreateShareRequest = z.infer<typeof createShareRequestSchema>;

export const updateShareRequestSchema = z
  .object({
    role: z.enum(SHARE_ROLES).optional(),
    /** Null clears the expiry; omitted leaves it as it is. */
    expiresInDays: z.number().int().min(1).max(MAX_SHARE_LIFETIME_DAYS).nullable().optional(),
  })
  .refine(
    (value) => value.role !== undefined || value.expiresInDays !== undefined,
    'Nothing to update',
  );
export type UpdateShareRequest = z.infer<typeof updateShareRequestSchema>;

/** What the owner sees about a link they created. */
export interface ShareResource {
  id: string;
  token: string;
  url: string;
  role: ShareRole;
  target: ShareTargetType;
  expiresAt: string | null;
  createdAt: string;
}

/**
 * What a link holder is allowed to do, stated by the server.
 *
 * The client renders its controls from this rather than from the role, so
 * adding a rule later changes one place and every button follows. The server
 * enforces the same rules independently — this is a description of them, never
 * the enforcement.
 */
export interface SharePermissions {
  canDownload: boolean;
  canUpload: boolean;
  canRename: boolean;
  canDelete: boolean;
  canCreateFolder: boolean;
}

export function permissionsFor(
  role: ShareRole,
  target: ShareTargetType = 'FOLDER',
): SharePermissions {
  const editing = role === 'EDIT';

  return {
    canDownload: true,
    canRename: editing,
    canDelete: editing,
    /*
      A link to one file has nowhere to put anything. Uploading and creating
      folders are folder capabilities, and reporting them as available for a
      file link would be promising a button the server would then refuse — the
      kind of gap where an interface and its API quietly disagree.
    */
    canUpload: editing && target === 'FOLDER',
    canCreateFolder: editing && target === 'FOLDER',
  };
}

/**
 * A file as a link holder sees it.
 *
 * Built as its own allowlist rather than by removing fields from the owner's
 * resource: a field added to `FileResource` later cannot leak here, because
 * nothing copies the row wholesale. The id is present — unlike the old
 * single-file share, an editor has to be able to name the file they are
 * renaming — but it is only ever accepted back inside this same share, whose
 * subtree the server re-checks on every request.
 */
export interface SharedFileResource {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
  links: {
    download: ResourceLink;
    preview?: ResourceLink;
  };
}

export interface SharedFolderResource {
  id: string;
  name: string;
  parentId: string | null;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

/** One place inside a shared folder: where you are, and what is there. */
export interface SharedFolderContents {
  /** The folder being looked at. The share root has `parentId: null` here. */
  folder: SharedFolderResource;
  /**
   * Ancestors up to the share root, outermost first — never above it. Someone
   * with a link to a subfolder must not learn the names of the folders it sits
   * inside.
   */
  path: FolderCrumb[];
  folders: SharedFolderResource[];
  files: SharedFileResource[];
}

/**
 * The answer to opening a share link.
 *
 * One shape for both kinds of target, discriminated by `target`, so a client
 * has one thing to fetch and one place to branch.
 */
export interface SharedView {
  target: ShareTargetType;
  role: ShareRole;
  permissions: SharePermissions;
  /** Display name of the owner, when they set one. Never their email. */
  ownerDisplayName: string | null;
  expiresAt: string | null;
  /** Present when the link points at a single file. */
  file?: SharedFileResource;
  /** Present when the link points at a folder. */
  contents?: SharedFolderContents;
  /** The name of the shared item, for a page title, whichever kind it is. */
  name: string;
  links: {
    /** Reporting abuse is offered on every share, as OWASP asks. */
    report: ResourceLink;
  };
}
