'use client';

import { useState } from 'react';
import type {
  DownloadUrlResponse,
  FileResource,
  FileSortField,
  UpdateFileRequest,
} from '@sfs/contracts';
import { apiRequest } from '@/lib/api-client';
import { formatBytes, formatContentType, formatDate, formatDateTime } from '@/lib/format';
import { Button, VisibilityBadge, cx } from '@/components/ui/primitives';
import { ShareControls } from '@/components/share-controls';

/**
 * Two glyphs, so the row's actions fit a narrow screen without truncating the
 * one thing a person actually scans for: the filename. Each button keeps its
 * `aria-label`, so nothing is lost when the text label is not rendered.
 */
function DownloadGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 2v8m0 0L5 7m3 3 3-3" />
      <path d="M2.5 11v1.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V11" />
    </svg>
  );
}

function DeleteGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1l.5-8" />
    </svg>
  );
}

/**
 * The file list, presented as a manifest.
 *
 * Every column here is a fact the server established: the size it measured, the
 * type it detected by reading the bytes, the moment it accepted the file. They
 * are set in mono for that reason. The filename is the one column a person
 * wrote, and it is the only one set in the sans face.
 */

interface FileTableProps {
  files: FileResource[];
  sortBy: FileSortField;
  sortOrder: 'asc' | 'desc';
  onSort: (field: FileSortField) => void;
  onUpdate: (file: FileResource, patch: UpdateFileRequest) => Promise<FileResource>;
  onDelete: (file: FileResource) => Promise<void>;
  onError: (message: string) => void;
}

export function FileTable({
  files,
  sortBy,
  sortOrder,
  onSort,
  onUpdate,
  onDelete,
  onError,
}: FileTableProps) {
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-line">
          {/* `w-full` makes the name column absorb the slack, so the action
              buttons stay pinned to the right edge at any table width. */}
          <SortableHeader
            field="filename"
            {...{ sortBy, sortOrder, onSort }}
            className="w-full pl-4"
          >
            Name
          </SortableHeader>
          <th scope="col" className="eyebrow hidden px-3 py-2.5 font-normal lg:table-cell">
            Type
          </th>
          <SortableHeader
            field="size"
            {...{ sortBy, sortOrder, onSort }}
            className="hidden sm:table-cell"
          >
            Size
          </SortableHeader>
          <SortableHeader
            field="createdAt"
            {...{ sortBy, sortOrder, onSort }}
            className="hidden md:table-cell"
          >
            Added
          </SortableHeader>
          <th scope="col" className="eyebrow px-3 py-2.5 font-normal">
            Access
          </th>
          <th scope="col" className="px-4 py-2.5">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>

      <tbody>
        {files.map((file) => (
          <FileRow
            key={file.id}
            file={file}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onError={onError}
          />
        ))}
      </tbody>
    </table>
  );
}

function SortableHeader({
  field,
  sortBy,
  sortOrder,
  onSort,
  className,
  children,
}: {
  field: FileSortField;
  sortBy: FileSortField;
  sortOrder: 'asc' | 'desc';
  onSort: (field: FileSortField) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const active = sortBy === field;

  return (
    <th
      scope="col"
      // Communicates the sort to assistive technology, which cannot see the arrow.
      aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cx('px-3 py-2.5 font-normal', className)}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={cx(
          'eyebrow inline-flex items-center gap-1 hover:text-ink',
          active && 'text-ink',
        )}
      >
        {children}
        <span aria-hidden="true" className={cx('text-[9px]', !active && 'opacity-0')}>
          {sortOrder === 'asc' ? '▲' : '▼'}
        </span>
      </button>
    </th>
  );
}

function FileRow({
  file,
  onUpdate,
  onDelete,
  onError,
}: {
  file: FileResource;
  onUpdate: (file: FileResource, patch: UpdateFileRequest) => Promise<FileResource>;
  onDelete: (file: FileResource) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const isPublic = file.visibility === 'PUBLIC';

  async function run(action: () => Promise<unknown>, failureMessage: string) {
    setBusy(true);
    try {
      await action();
    } catch {
      // The hook has already rolled the row back; this only has to explain why.
      onError(failureMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr className="record-in border-b border-line align-middle last:border-b-0 hover:bg-sunken/60">
        <td className="w-full max-w-0 py-3 pl-4 pr-3">
          <p className="truncate text-sm font-medium text-ink" title={file.filename}>
            {file.filename}
          </p>
          {/* The columns hidden on narrow screens reappear here, so nothing is lost. */}
          <p className="measured mt-0.5 truncate text-[13px] text-faint sm:hidden">
            {formatBytes(file.size)} · {formatDate(file.createdAt)}
          </p>
        </td>

        <td className="measured hidden px-3 py-3 text-[13px] text-muted lg:table-cell">
          {formatContentType(file.contentType)}
        </td>

        <td className="measured hidden whitespace-nowrap px-3 py-3 text-[13px] text-muted sm:table-cell">
          {formatBytes(file.size)}
        </td>

        <td
          className="measured hidden whitespace-nowrap px-3 py-3 text-[13px] text-muted md:table-cell"
          title={formatDateTime(file.createdAt)}
        >
          {formatDate(file.createdAt)}
        </td>

        <td className="px-3 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () => onUpdate(file, { visibility: isPublic ? 'PRIVATE' : 'PUBLIC' }),
                isPublic ? 'Could not stop sharing that file.' : 'Could not create a share link.',
              )
            }
            className="rounded-full disabled:opacity-50"
            aria-label={isPublic ? `Stop sharing ${file.filename}` : `Share ${file.filename}`}
          >
            <VisibilityBadge visibility={file.visibility} />
          </button>
        </td>

        <td className="py-3 pl-3 pr-4">
          <div className="flex items-center justify-end gap-1">
            {confirmingDelete ? (
              <>
                <span className="mr-1 text-[13px] text-muted">Delete?</span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>
                  Keep
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(() => onDelete(file), 'Could not delete that file.')}
                >
                  Delete
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={`Download ${file.filename}`}
                  /**
                   * Two steps, because a navigation cannot carry the access
                   * token: ask the API for a signed URL, then send the browser
                   * to it so the download behaves like any other download —
                   * resumable, visible in the download manager, and never held
                   * in a blob in memory.
                   */
                  onClick={() =>
                    void run(async () => {
                      const link = await apiRequest<DownloadUrlResponse>(
                        `/api/v1/files/${file.id}/download-url`,
                      );
                      window.location.href = link.url;
                    }, 'Could not start that download.')
                  }
                >
                  <DownloadGlyph />
                  <span className="hidden sm:inline">Download</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${file.filename}`}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <DeleteGlyph />
                  <span className="hidden sm:inline">Delete</span>
                </Button>
              </>
            )}
          </div>
        </td>
      </tr>

      {isPublic ? (
        <tr className="border-b border-line last:border-b-0">
          <td colSpan={6} className="px-4 pb-3">
            <ShareControls
              file={file}
              busy={busy}
              onRevoke={() =>
                void run(
                  () => onUpdate(file, { visibility: 'PRIVATE' }),
                  'Could not stop sharing that file.',
                )
              }
              onRotate={() =>
                void run(
                  () => onUpdate(file, { rotateShareToken: true }),
                  'Could not replace the share link.',
                )
              }
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}
