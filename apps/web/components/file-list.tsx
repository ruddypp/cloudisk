'use client';

import { useState } from 'react';
import type { FileResource, FileSortField, FolderResource } from '@sfs/contracts';
import type { UploadTask } from '@/lib/upload-manager';
import { formatBytes, formatContentType, formatDate, formatDateTime } from '@/lib/format';
import { draggedFileId, isFileMove, startFileDrag } from '@/lib/dnd';
import { FileThumbnail } from '@/components/file-thumbnail';
import { fileGlyphFor, FolderIcon } from '@/components/icons';
import { FileMenu, FolderMenu } from '@/components/item-menu';
import { ShareState, cx } from '@/components/ui/primitives';

/**
 * Files as rows.
 *
 * The same information as the grid, ordered so it can be compared down a
 * column: this is the view for "which of these is the big one" and "what did I
 * add last week". Sorting lives here and nowhere else, because sorting only
 * means something when things are in a line.
 */

interface FileListProps {
  folders: FolderResource[];
  files: FileResource[];
  uploads: UploadTask[];
  isSelected: (item: { kind: 'file' | 'folder'; id: string }) => boolean;
  sortBy: FileSortField;
  sortOrder: 'asc' | 'desc';
  onSort: (field: FileSortField) => void;
  onSelect: (file: FileResource, event: React.MouseEvent) => void;
  onSelectFolder: (folder: FolderResource, event: React.MouseEvent) => void;
  onContextMenu: (
    target: { kind: 'file'; file: FileResource } | { kind: 'folder'; folder: FolderResource },
    event: React.MouseEvent,
  ) => void;
  /** Double-click, which opens the viewer. */
  onOpenFile: (file: FileResource) => void;
  onDownloadFile: (file: FileResource) => void;
  onShareFile: (file: FileResource) => void;
  onRenameFile: (file: FileResource) => void;
  onDeleteFile: (file: FileResource) => void;
  onOpenFolder: (folderId: string) => void;
  onRenameFolder: (folder: FolderResource) => void;
  onShareFolder: (folder: FolderResource) => void;
  onDeleteFolder: (folder: FolderResource) => void;
  onMoveFile: (fileId: string, folderId: string) => void;
}

export function FileList({
  folders,
  files,
  uploads,
  isSelected,
  sortBy,
  sortOrder,
  onSort,
  onSelect,
  onSelectFolder,
  onContextMenu,
  onOpenFile,
  onDownloadFile,
  onShareFile,
  onRenameFile,
  onDeleteFile,
  onOpenFolder,
  onRenameFolder,
  onShareFolder,
  onDeleteFolder,
  onMoveFile,
}: FileListProps) {
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-line">
          <SortHeader
            field="filename"
            {...{ sortBy, sortOrder, onSort }}
            className="w-full pl-3 sm:pl-4"
          >
            Name
          </SortHeader>
          <th scope="col" className="field-label hidden px-3 py-2.5 font-semibold lg:table-cell">
            Type
          </th>
          <SortHeader
            field="size"
            {...{ sortBy, sortOrder, onSort }}
            className="hidden sm:table-cell"
          >
            Size
          </SortHeader>
          <SortHeader
            field="createdAt"
            {...{ sortBy, sortOrder, onSort }}
            className="hidden md:table-cell"
          >
            Added
          </SortHeader>
          <th scope="col" className="px-3 py-2.5 pr-3 sm:pr-4">
            <span className="sr-only">Sharing</span>
          </th>
        </tr>
      </thead>

      <tbody>
        {folders.map((folder) => (
          <FolderRow
            key={folder.id}
            folder={folder}
            onOpen={onOpenFolder}
            selected={isSelected({ kind: 'folder', id: folder.id })}
            onSelect={onSelectFolder}
            onContextMenu={onContextMenu}
            onRename={onRenameFolder}
            onShare={onShareFolder}
            onDelete={onDeleteFolder}
            onMoveFile={onMoveFile}
          />
        ))}

        {uploads.map((task) => (
          <UploadRow key={task.id} task={task} />
        ))}

        {files.map((file) => (
          <tr
            key={file.id}
            draggable
            onDragStart={(event) => startFileDrag(event, file.id)}
            // Convenience for a pointer. The filename below is the real control:
            // a row is not focusable, so a click handler here alone would put
            // this whole view out of reach of a keyboard.
            onClick={(event) => onSelect(file, event)}
            onDoubleClick={() => onOpenFile(file)}
            onContextMenu={(event) => onContextMenu({ kind: 'file', file }, event)}
            className={cx(
              'tile-in cursor-pointer border-b border-line last:border-b-0',
              isSelected({ kind: 'file', id: file.id }) ? 'bg-honey-wash' : 'hover:bg-sunken/70',
            )}
          >
            <td className="w-full max-w-0 py-2 pl-3 pr-3 sm:pl-4">
              <div className="flex items-center gap-3">
                <FileThumbnail
                  fileId={file.id}
                  filename={file.filename}
                  contentType={file.contentType}
                  size="row"
                />
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={(event) => {
                      // The row handles this too; stop it running twice.
                      event.stopPropagation();
                      onSelect(file, event);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      onOpenFile(file);
                    }}
                    aria-pressed={isSelected({ kind: 'file', id: file.id })}
                    className="block max-w-full truncate rounded-control text-left text-[13px] font-semibold text-ink"
                    title={file.filename}
                  >
                    {file.filename}
                  </button>
                  {/* The columns hidden on a narrow screen reappear here. */}
                  <p className="truncate text-[12px] text-faint sm:hidden">
                    {formatBytes(file.size)} · {formatDate(file.createdAt)}
                  </p>
                </div>
              </div>
            </td>

            <td className="hidden px-3 py-2 text-[13px] text-muted lg:table-cell">
              {formatContentType(file.contentType)}
            </td>
            <td className="hidden whitespace-nowrap px-3 py-2 text-[13px] text-muted sm:table-cell">
              {formatBytes(file.size)}
            </td>
            <td
              className="hidden whitespace-nowrap px-3 py-2 text-[13px] text-muted md:table-cell"
              title={formatDateTime(file.createdAt)}
            >
              {formatDate(file.createdAt)}
            </td>

            <td className="py-2 pl-3 pr-3 text-right sm:pr-4">
              <div className="flex items-center justify-end gap-1.5">
                <ShareState shared={file.visibility === 'PUBLIC'} />
                <FileMenu
                  file={file}
                  onOpen={() => onOpenFile(file)}
                  onDownload={() => onDownloadFile(file)}
                  onShare={() => onShareFile(file)}
                  onRename={() => onRenameFile(file)}
                  onDelete={() => onDeleteFile(file)}
                />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A folder row: opening it is the primary action, and it accepts a drop. */
function FolderRow({
  folder,
  selected,
  onSelect,
  onContextMenu,
  onOpen,
  onRename,
  onShare,
  onDelete,
  onMoveFile,
}: {
  folder: FolderResource;
  selected: boolean;
  onSelect: (folder: FolderResource, event: React.MouseEvent) => void;
  onContextMenu: (
    target: { kind: 'file'; file: FileResource } | { kind: 'folder'; folder: FolderResource },
    event: React.MouseEvent,
  ) => void;
  onOpen: (folderId: string) => void;
  onRename: (folder: FolderResource) => void;
  onShare: (folder: FolderResource) => void;
  onDelete: (folder: FolderResource) => void;
  onMoveFile: (fileId: string, folderId: string) => void;
}) {
  const [over, setOver] = useState(false);

  return (
    <tr
      onDragOver={(event) => {
        if (!isFileMove(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!isFileMove(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        const fileId = draggedFileId(event);
        if (fileId) onMoveFile(fileId, folder.id);
      }}
      onClick={(event) => onSelect(folder, event)}
      onDoubleClick={() => onOpen(folder.id)}
      onContextMenu={(event) => onContextMenu({ kind: 'folder', folder }, event)}
      className={cx(
        'tile-in cursor-pointer border-b border-line',
        over || selected ? 'bg-honey-wash' : 'hover:bg-sunken/70',
      )}
    >
      <td className="w-full max-w-0 py-2 pl-3 pr-3 sm:pl-4">
        <div className="flex items-center gap-3">
          <FolderIcon className="size-5 shrink-0 text-faint" />
          <button
            type="button"
            onClick={(event) => {
              // The row handles selection; the name is the keyboard-reachable
              // way to open, which is what a double click does with a pointer.
              event.stopPropagation();
              onOpen(folder.id);
            }}
            className="min-w-0 truncate rounded-control text-left text-[13px] font-semibold text-ink"
            title={folder.name}
          >
            {folder.name}
          </button>
        </div>
      </td>

      <td className="hidden px-3 py-2 text-[13px] text-muted lg:table-cell">Folder</td>
      <td className="hidden px-3 py-2 text-[13px] text-muted sm:table-cell">
        {folder.itemCount === 0 ? '—' : `${folder.itemCount} items`}
      </td>
      <td className="hidden px-3 py-2 text-[13px] text-muted md:table-cell">
        {formatDate(folder.createdAt)}
      </td>

      <td className="py-2 pl-3 pr-3 text-right sm:pr-4">
        <div className="flex items-center justify-end gap-0.5">
          <FolderMenu
            folder={folder}
            onOpen={() => onOpen(folder.id)}
            onShare={() => onShare(folder)}
            onRename={() => onRename(folder)}
            onDelete={() => onDelete(folder)}
          />
        </div>
      </td>
    </tr>
  );
}

function SortHeader({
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
      // Conveys the sort to assistive technology, which cannot see the caret.
      aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cx('px-3 py-2.5', className)}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={cx(
          'field-label inline-flex items-center gap-1 font-semibold hover:text-ink',
          active && 'text-ink',
        )}
      >
        {children}
        <span aria-hidden="true" className={cx('text-[8px]', !active && 'opacity-0')}>
          {sortOrder === 'asc' ? '▲' : '▼'}
        </span>
      </button>
    </th>
  );
}

function UploadRow({ task }: { task: UploadTask }) {
  const Glyph = fileGlyphFor(task.contentType);
  const failed = task.status === 'failed';

  return (
    <tr className="tile-in border-b border-line">
      <td colSpan={5} className="px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-3">
          <Glyph className={cx('size-5 shrink-0', failed ? 'text-alert' : 'text-muted')} />

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">{task.filename}</p>

            {/* A plain track, because a row has no area to fill the way a tile does. */}
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-sunken">
              <div
                className={cx(
                  'h-full rounded-full transition-[width]',
                  failed ? 'bg-alert' : 'bg-honey',
                )}
                style={{ width: `${task.status === 'transferring' ? task.progress : 100}%` }}
              />
            </div>
          </div>

          <span
            aria-live="polite"
            className={cx(
              'shrink-0 text-[12px] font-medium',
              failed ? 'text-alert' : 'text-honey-strong',
            )}
          >
            {failed ? 'Failed' : task.status === 'transferring' ? `${task.progress}%` : 'Checking…'}
          </span>
        </div>
      </td>
    </tr>
  );
}
