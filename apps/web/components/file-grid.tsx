'use client';

import { useState } from 'react';
import type { FileResource, FolderResource } from '@sfs/contracts';
import type { UploadTask } from '@/lib/upload-manager';
import { formatBytes, formatDate } from '@/lib/format';
import { draggedFileId, isFileMove, startFileDrag } from '@/lib/dnd';
import { FileThumbnail } from '@/components/file-thumbnail';
import { fileGlyphFor, FolderIcon } from '@/components/icons';
import { FileMenu, FolderMenu } from '@/components/item-menu';
import { ShareState, cx } from '@/components/ui/primitives';

/**
 * Files as tiles.
 *
 * A tile carries only what you scan for — what the file looks like, what it is
 * called, and whether anyone outside the account can reach it. A single click
 * selects, a double click opens, and everything else lives behind the three
 * dots, so the grid never becomes a field of small buttons.
 */

interface FileGridProps {
  folders: FolderResource[];
  files: FileResource[];
  uploads: UploadTask[];
  /** Every selected item, files and folders together. */
  isSelected: (item: { kind: 'file' | 'folder'; id: string }) => boolean;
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

export function FileGrid({
  folders,
  files,
  uploads,
  isSelected,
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
}: FileGridProps) {
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4 lg:grid-cols-4 xl:grid-cols-5">
      {/* Folders first, the way every file manager has always shown them. */}
      {folders.map((folder) => (
        <li key={folder.id}>
          <FolderTile
            folder={folder}
            selected={isSelected({ kind: 'folder', id: folder.id })}
            onSelect={onSelectFolder}
            onContextMenu={onContextMenu}
            onOpen={onOpenFolder}
            onRename={onRenameFolder}
            onShare={onShareFolder}
            onDelete={onDeleteFolder}
            onMoveFile={onMoveFile}
          />
        </li>
      ))}

      {uploads.map((task) => (
        <li key={task.id}>
          <UploadTile task={task} />
        </li>
      ))}

      {files.map((file) => (
        <li key={file.id}>
          <FileTile
            file={file}
            selected={isSelected({ kind: 'file', id: file.id })}
            onSelect={onSelect}
            onContextMenu={onContextMenu}
            onOpen={onOpenFile}
            onDownload={onDownloadFile}
            onShare={onShareFile}
            onRename={onRenameFile}
            onDelete={onDeleteFile}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * A folder: single click selects it, double click opens it, and it is somewhere
 * a file can be dropped.
 *
 * Clicking used to open it outright, which is the odd one out in a screen where
 * everything else selects — and it made a folder impossible to include in a
 * multiple selection at all.
 */
function FolderTile({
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
    <div
      onDragOver={(event) => {
        if (!isFileMove(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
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
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen(folder.id);
      }}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      className={cx(
        'tile-in cursor-default overflow-hidden rounded-tile border transition-colors',
        over
          ? 'border-honey bg-honey-wash'
          : selected
            ? 'border-honey bg-honey-wash ring-2 ring-honey'
            : 'border-line bg-surface hover:bg-honey-wash/40',
      )}
    >
      <div className="flex aspect-[4/3] w-full items-center justify-center">
        <FolderIcon className={cx('size-10', over ? 'text-honey-strong' : 'text-faint')} />
      </div>

      <div className="flex items-center gap-1 border-t border-line px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-ink" title={folder.name}>
            {folder.name}
          </p>
          <p className="mt-0.5 truncate text-[12px] text-faint">
            {folder.itemCount === 0
              ? 'Empty'
              : `${folder.itemCount} ${folder.itemCount === 1 ? 'item' : 'items'}`}
          </p>
        </div>

        <FolderMenu
          folder={folder}
          onOpen={() => onOpen(folder.id)}
          onShare={() => onShare(folder)}
          onRename={() => onRename(folder)}
          onDelete={() => onDelete(folder)}
        />
      </div>
    </div>
  );
}

function FileTile({
  file,
  selected,
  onSelect,
  onContextMenu,
  onOpen,
  onDownload,
  onShare,
  onRename,
  onDelete,
}: {
  file: FileResource;
  selected: boolean;
  onSelect: (file: FileResource, event: React.MouseEvent) => void;
  onContextMenu: (
    target: { kind: 'file'; file: FileResource } | { kind: 'folder'; folder: FolderResource },
    event: React.MouseEvent,
  ) => void;
  onOpen: (file: FileResource) => void;
  onDownload: (file: FileResource) => void;
  onShare: (file: FileResource) => void;
  onRename: (file: FileResource) => void;
  onDelete: (file: FileResource) => void;
}) {
  return (
    /*
      A div with a role rather than a <button>: the tile now holds a menu, and
      a button inside a button is invalid markup that browsers resolve by
      dropping one of them. The keyboard behaviour a button would have given is
      restored explicitly — Enter and Space open the file, which is what they do
      in every file manager.
    */
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(event) => startFileDrag(event, file.id)}
      onClick={(event) => onSelect(file, event)}
      onDoubleClick={() => onOpen(file)}
      onContextMenu={(event) => onContextMenu({ kind: 'file', file }, event)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen(file);
      }}
      aria-pressed={selected}
      className={cx(
        'tile-in group block w-full cursor-default overflow-hidden rounded-tile border bg-surface text-left',
        'transition-colors',
        selected
          ? 'border-honey ring-2 ring-honey'
          : 'border-line hover:border-line-strong hover:bg-honey-wash/40',
      )}
    >
      <FileThumbnail fileId={file.id} filename={file.filename} contentType={file.contentType} />

      <div className="flex items-center gap-1 border-t border-line px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-ink" title={file.filename}>
            {file.filename}
          </p>

          <div className="mt-1 flex items-center gap-2">
            <span className="truncate text-[12px] text-faint">
              {formatBytes(file.size)} · {formatDate(file.createdAt)}
            </span>
            <ShareState shared={file.visibility === 'PUBLIC'} />
          </div>
        </div>

        <FileMenu
          file={file}
          onOpen={() => onOpen(file)}
          onDownload={() => onDownload(file)}
          onShare={() => onShare(file)}
          onRename={() => onRename(file)}
          onDelete={() => onDelete(file)}
        />
      </div>
    </div>
  );
}

/**
 * A file on its way in.
 *
 * The tile fills with honey from the bottom as bytes leave the browser, so the
 * thing that is progressing is the file itself. The label underneath names the
 * step rather than repeating the percentage, because "verifying" and "stuck at
 * 40%" call for different reactions from the person watching.
 */
function UploadTile({ task }: { task: UploadTask }) {
  const Glyph = fileGlyphFor(task.contentType);
  const failed = task.status === 'failed';

  return (
    <div
      style={{ '--upload-progress': `${task.progress}%` } as React.CSSProperties}
      className={cx(
        'tile-in overflow-hidden rounded-tile border bg-surface',
        failed ? 'border-alert/40' : 'border-honey-line',
      )}
    >
      {/*
        The fill rises through the tile itself. The glyph sits on top of it with
        nothing boxed around it, so what is filling is plainly the file.
      */}
      <div
        className={cx(
          'relative flex aspect-[4/3] w-full items-center justify-center',
          task.status === 'transferring' ? 'tile-filling bg-honey-wash' : 'bg-surface',
        )}
      >
        <Glyph className={cx('relative size-10', failed ? 'text-alert' : 'text-muted')} />
      </div>

      <div className="border-t border-line px-3 py-2.5">
        <p className="truncate text-[13px] font-semibold text-ink" title={task.filename}>
          {task.filename}
        </p>
        <p
          className={cx('mt-1 truncate text-[12px]', failed ? 'text-alert' : 'text-honey-strong')}
          aria-live="polite"
        >
          {describe(task)}
        </p>
      </div>
    </div>
  );
}

function describe(task: UploadTask): string {
  switch (task.status) {
    case 'reserving':
      return 'Getting ready…';
    case 'transferring':
      return `Uploading — ${task.progress}%`;
    case 'verifying':
      return 'Checking the file…';
    case 'done':
      return 'Uploaded';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return task.error ?? 'Upload failed';
  }
}
