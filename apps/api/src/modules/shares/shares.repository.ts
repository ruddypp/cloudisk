import type { File, Folder, Prisma, PrismaClient, Share, ShareRole } from '@prisma/client';

/**
 * Every database access for shares.
 *
 * Two predicates repeat throughout and are named once here: a share is *live*
 * when it has not been revoked and has not expired, and every owner-side lookup
 * is scoped by `ownerId` in the statement rather than by a check after a read.
 */

export interface ShareWithTarget extends Share {
  file: (File & { owner: { displayName: string | null } }) | null;
  folder: Folder | null;
  owner: { displayName: string | null };
}

/** Revoked or expired links must be indistinguishable from ones never issued. */
export function liveShareFilter(now: Date): Prisma.ShareWhereInput {
  return {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

export class SharesRepository {
  constructor(private readonly db: PrismaClient) {}

  create(input: {
    token: string;
    ownerId: string;
    fileId?: string;
    folderId?: string;
    role: ShareRole;
    expiresAt: Date | null;
  }): Promise<Share> {
    return this.db.share.create({
      data: {
        token: input.token,
        ownerId: input.ownerId,
        fileId: input.fileId ?? null,
        folderId: input.folderId ?? null,
        role: input.role,
        expiresAt: input.expiresAt,
      },
    });
  }

  /**
   * Resolves a token to the share and whatever it points at.
   *
   * The target is filtered here too: a share whose file has been deleted, or
   * whose folder has been removed, resolves to nothing rather than to a row
   * with a dangling target.
   */
  async findLiveByToken(token: string, now: Date): Promise<ShareWithTarget | null> {
    const share = await this.db.share.findFirst({
      where: { token, ...liveShareFilter(now) },
      include: {
        file: { include: { owner: { select: { displayName: true } } } },
        folder: true,
        owner: { select: { displayName: true } },
      },
    });

    if (!share) return null;

    const fileIsUsable = share.file && share.file.deletedAt === null && share.file.status === 'READY';
    const folderIsUsable = share.folder && share.folder.deletedAt === null;
    if (!fileIsUsable && !folderIsUsable) return null;

    return share;
  }

  findOwned(ownerId: string, shareId: string): Promise<Share | null> {
    return this.db.share.findFirst({ where: { id: shareId, ownerId, revokedAt: null } });
  }

  /** Live shares pointing straight at these files. Used to render their state. */
  liveForFiles(ownerId: string, fileIds: string[], now: Date): Promise<Share[]> {
    return this.db.share.findMany({
      where: { ownerId, fileId: { in: fileIds }, ...liveShareFilter(now) },
      orderBy: { createdAt: 'desc' },
    });
  }

  liveForFolders(ownerId: string, folderIds: string[], now: Date): Promise<Share[]> {
    return this.db.share.findMany({
      where: { ownerId, folderId: { in: folderIds }, ...liveShareFilter(now) },
      orderBy: { createdAt: 'desc' },
    });
  }

  update(
    ownerId: string,
    shareId: string,
    data: { role?: ShareRole; expiresAt?: Date | null },
  ): Promise<Prisma.BatchPayload> {
    return this.db.share.updateMany({ where: { id: shareId, ownerId, revokedAt: null }, data });
  }

  /**
   * Revokes without deleting.
   *
   * The row stays so the token stays burned. Deleting it would leave the value
   * free to be minted again by chance, and would erase the record that a link
   * ever existed — which is exactly what someone auditing an incident needs.
   */
  revokeAllForFile(ownerId: string, fileId: string): Promise<Prisma.BatchPayload> {
    return this.db.share.updateMany({
      where: { ownerId, fileId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  revokeAllForFolders(ownerId: string, folderIds: string[]): Promise<Prisma.BatchPayload> {
    return this.db.share.updateMany({
      where: { ownerId, folderId: { in: folderIds }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  revoke(ownerId: string, shareId: string): Promise<Prisma.BatchPayload> {
    return this.db.share.updateMany({
      where: { id: shareId, ownerId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
