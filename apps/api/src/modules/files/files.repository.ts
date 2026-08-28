import type { File, FileVisibility, Prisma, PrismaClient } from '@prisma/client';
import type { FileSortField, ListFilesQuery } from '@sfs/contracts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';

/**
 * Every database access for files.
 *
 * The signature of each method is the security boundary: `ownerId` is a required
 * parameter, never an optional filter applied later. A caller cannot express
 * "find this file" without also saying whose file it must be, so the ownership
 * check cannot be forgotten at a call site.
 */

/** Rows that are visible to their owner: not soft-deleted. */
const notDeleted = { deletedAt: null } as const;

const SORT_COLUMN: Record<FileSortField, 'createdAt' | 'size' | 'originalName'> = {
  createdAt: 'createdAt',
  size: 'size',
  filename: 'originalName',
};

export interface ListResult {
  items: File[];
  nextCursor: string | null;
  hasNextPage: boolean;
}

export interface CreatePendingFileInput {
  ownerId: string;
  folderId: string | null;
  storageKey: string;
  originalName: string;
  declaredContentType: string;
  declaredSize: number;
  visibility: FileVisibility;
  uploadExpiresAt: Date;
}

export class FilesRepository {
  constructor(private readonly db: PrismaClient) {}

  createPending(input: CreatePendingFileInput): Promise<File> {
    return this.db.file.create({
      data: {
        ownerId: input.ownerId,
        folderId: input.folderId,
        storageKey: input.storageKey,
        originalName: input.originalName,
        declaredContentType: input.declaredContentType,
        // The confirmed values are written by `completeUpload` after the stored
        // object has been inspected. Until then these hold the client's claim.
        contentType: input.declaredContentType,
        size: BigInt(input.declaredSize),
        visibility: input.visibility,
        status: 'PENDING',
        uploadExpiresAt: input.uploadExpiresAt,
      },
    });
  }

  /** A file the caller owns, in any status. Returns null for everyone else's. */
  findOwned(ownerId: string, fileId: string): Promise<File | null> {
    return this.db.file.findFirst({ where: { id: fileId, ownerId, ...notDeleted } });
  }

  markReady(
    fileId: string,
    data: { contentType: string; size: number; checksumSha256: string | null },
  ): Promise<File> {
    return this.db.file.update({
      where: { id: fileId },
      data: {
        status: 'READY',
        contentType: data.contentType,
        size: BigInt(data.size),
        checksumSha256: data.checksumSha256,
        uploadExpiresAt: null,
      },
    });
  }

  markFailed(fileId: string): Promise<File> {
    return this.db.file.update({
      where: { id: fileId },
      data: { status: 'FAILED', deletedAt: new Date(), uploadExpiresAt: null },
    });
  }

  update(
    ownerId: string,
    fileId: string,
    data: {
      originalName?: string;
      visibility?: FileVisibility;
      folderId?: string | null;
    },
  ): Promise<Prisma.BatchPayload> {
    // `updateMany` rather than `update`, because only the former accepts a
    // non-unique WHERE — which is what lets the ownership predicate live in the
    // statement itself instead of in a preceding read.
    return this.db.file.updateMany({ where: { id: fileId, ownerId, ...notDeleted }, data });
  }

  /**
   * Soft-deletes a file and kills every link to it in the same statement.
   *
   * Deleting a file has to take its links with it. Leaving a share row live
   * would leave a URL that resolves to a row the owner believes is gone — the
   * one outcome a delete button must never produce.
   */
  async softDelete(ownerId: string, fileId: string): Promise<Prisma.BatchPayload> {
    return this.db.$transaction(async (tx) => {
      const result = await tx.file.updateMany({
        where: { id: fileId, ownerId, ...notDeleted },
        data: { deletedAt: new Date(), visibility: 'PRIVATE' },
      });

      if (result.count > 0) {
        await tx.share.updateMany({
          where: { ownerId, fileId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return result;
    });
  }

  /** Bytes consumed by a user's confirmed files. Drives quota enforcement. */
  async sumUsedBytes(ownerId: string): Promise<number> {
    const result = await this.db.file.aggregate({
      where: { ownerId, status: 'READY', ...notDeleted },
      _sum: { size: true },
    });
    return Number(result._sum.size ?? 0n);
  }

  /**
   * Bytes promised to in-flight uploads that have not been confirmed yet.
   *
   * Counted against the quota alongside stored bytes. Without it, a user could
   * open a thousand concurrent reservations, each individually within budget,
   * and blow through the limit the moment they all complete.
   */
  async sumReservedBytes(ownerId: string, now: Date): Promise<number> {
    const result = await this.db.file.aggregate({
      where: { ownerId, status: 'PENDING', uploadExpiresAt: { gt: now }, ...notDeleted },
      _sum: { size: true },
    });
    return Number(result._sum.size ?? 0n);
  }

  /**
   * Keyset pagination.
   *
   * The page is fetched with `limit + 1` rows: if the extra row comes back there
   * is a next page, and it is dropped from the response. That avoids a second
   * `COUNT(*)` per request, which is the expensive half of offset pagination on
   * a growing table.
   */
  async list(
    ownerId: string,
    query: ListFilesQuery,
    folderId: string | null | undefined,
  ): Promise<ListResult> {
    const column = SORT_COLUMN[query.sortBy];
    const direction = query.sortOrder;

    const where: Prisma.FileWhereInput = {
      ownerId,
      ...notDeleted,
      // PENDING and FAILED rows are bookkeeping, not files the user has.
      status: 'READY',
      ...(query.visibility ? { visibility: query.visibility } : {}),
      /*
        A search deliberately ignores the folder scope and looks everywhere.
        Someone who has started typing a name has stopped caring where they
        filed it — this is how Drive behaves, and expecting people to navigate
        to a folder before searching it defeats the point of searching.
      */
      ...(query.q
        ? { originalName: { contains: query.q, mode: 'insensitive' } }
        : folderId !== undefined
          ? { folderId }
          : {}),
      ...(query.cursor ? { AND: [buildKeysetPredicate(column, direction, query.cursor)] } : {}),
    };

    const rows = await this.db.file.findMany({
      where,
      orderBy: [{ [column]: direction }, { id: direction }],
      take: query.limit + 1,
    });

    const hasNextPage = rows.length > query.limit;
    const items = hasNextPage ? rows.slice(0, query.limit) : rows;
    const last = items.at(-1);

    return {
      items,
      hasNextPage,
      nextCursor:
        hasNextPage && last
          ? encodeCursor({ value: serialiseSortValue(column, last), id: last.id })
          : null,
    };
  }

  // -- maintenance --------------------------------------------------------

  /** Reservations whose upload window has closed without a confirmation. */
  findAbandonedUploads(now: Date, limit: number): Promise<File[]> {
    return this.db.file.findMany({
      where: { status: 'PENDING', uploadExpiresAt: { lt: now } },
      take: limit,
    });
  }

  /**
   * Soft-deleted rows old enough to remove from storage for good.
   *
   * The cutoff is what makes the trash a trash rather than a delay: until it
   * passes, the row is recoverable and its object is still there to recover.
   */
  findPurgeable(limit: number, deletedBefore: Date): Promise<File[]> {
    return this.db.file.findMany({
      where: { deletedAt: { not: null, lt: deletedBefore }, purgedAt: null },
      take: limit,
    });
  }

  /** What is in the trash, newest deletion first. */
  listDeleted(ownerId: string, limit: number): Promise<File[]> {
    return this.db.file.findMany({
      where: { ownerId, deletedAt: { not: null }, purgedAt: null, status: 'READY' },
      orderBy: { deletedAt: 'desc' },
      take: limit,
    });
  }

  findDeleted(ownerId: string, fileId: string): Promise<File | null> {
    return this.db.file.findFirst({
      where: { id: fileId, ownerId, deletedAt: { not: null }, purgedAt: null },
    });
  }

  /**
   * Puts a file back.
   *
   * The folder it was in may itself have been deleted since, so the caller
   * decides where it lands — restoring into a folder that is in the trash would
   * make the file invisible again, which is not what "restore" promised.
   */
  restore(ownerId: string, fileId: string, folderId: string | null): Promise<Prisma.BatchPayload> {
    return this.db.file.updateMany({
      where: { id: fileId, ownerId, deletedAt: { not: null }, purgedAt: null },
      data: { deletedAt: null, folderId },
    });
  }

  /** Marks a row for immediate removal, bypassing the retention window. */
  expireNow(ownerId: string, fileId: string): Promise<Prisma.BatchPayload> {
    return this.db.file.updateMany({
      where: { id: fileId, ownerId, deletedAt: { not: null }, purgedAt: null },
      // Dated in the past so the next sweep treats it as long expired. The
      // object is removed by the same code path as every other purge, rather
      // than by a second one written for this button.
      data: { deletedAt: new Date(0) },
    });
  }

  /**
   * Records that the object behind a soft-deleted row is gone from storage.
   *
   * Only `purgedAt` is written. The row's status still describes what happened
   * to the upload — abandoned, rejected, or deleted by its owner — and
   * overwriting that here would erase the reason.
   */
  markPurged(fileId: string): Promise<File> {
    return this.db.file.update({
      where: { id: fileId },
      data: { purgedAt: new Date() },
    });
  }
}

function serialiseSortValue(column: 'createdAt' | 'size' | 'originalName', row: File): string {
  switch (column) {
    case 'createdAt':
      return row.createdAt.toISOString();
    case 'size':
      return row.size.toString();
    case 'originalName':
      return row.originalName;
  }
}

function deserialiseSortValue(
  column: 'createdAt' | 'size' | 'originalName',
  value: string,
): Date | bigint | string {
  switch (column) {
    case 'createdAt':
      return new Date(value);
    case 'size':
      return BigInt(value);
    case 'originalName':
      return value;
  }
}

/**
 * `(sortColumn, id) > (value, id)` expressed in Prisma's query builder.
 *
 * Postgres supports row-value comparison directly, but Prisma has no syntax for
 * it, so the equivalent disjunction is written out: strictly past the sort value,
 * or equal to it and strictly past the id. The composite index on
 * `(ownerId, sortColumn)` still serves this.
 */
function buildKeysetPredicate(
  column: 'createdAt' | 'size' | 'originalName',
  direction: 'asc' | 'desc',
  cursor: string,
): Prisma.FileWhereInput {
  const { value, id } = decodeCursor(cursor);
  const operator = direction === 'asc' ? 'gt' : 'lt';
  const boundary = deserialiseSortValue(column, value);

  return {
    OR: [
      { [column]: { [operator]: boundary } },
      { AND: [{ [column]: boundary }, { id: { [operator]: id } }] },
    ],
  };
}
