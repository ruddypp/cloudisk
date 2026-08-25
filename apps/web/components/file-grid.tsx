'use client';

import type { FileResource } from '@sfs/contracts';
import type { UploadTask } from '@/lib/upload-manager';
import { formatBytes, formatDate } from '@/lib/format';
import { FileThumbnail } from '@/components/file-thumbnail';
import { fileGlyphFor } from '@/components/icons';
import { ShareState, cx } from '@/components/ui/primitives';

/**
 * Files as tiles.
 *
 * A tile carries only what you scan for — what the file looks like, what it is
 * called, and whether anyone outside the account can reach it. Everything you
 * can *do* to a file lives in the details panel, so a tile has exactly one
 * interaction and the grid never becomes a field of small buttons.
 */

interface FileGridProps {
  files: FileResource[];
  uploads: UploadTask[];
  selectedId: string | null;
  onSelect: (file: FileResource) => void;
}

export function FileGrid({ files, uploads, selectedId, onSelect }: FileGridProps) {
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4 lg:grid-cols-4 xl:grid-cols-5">
      {uploads.map((task) => (
        <li key={task.id}>
          <UploadTile task={task} />
        </li>
      ))}

      {files.map((file) => (
        <li key={file.id}>
          <FileTile file={file} selected={file.id === selectedId} onSelect={onSelect} />
        </li>
      ))}
    </ul>
  );
}

function FileTile({
  file,
  selected,
  onSelect,
}: {
  file: FileResource;
  selected: boolean;
  onSelect: (file: FileResource) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(file)}
      aria-pressed={selected}
      className={cx(
        'tile-in group block w-full overflow-hidden rounded-tile border bg-surface text-left',
        'transition-colors',
        selected
          ? 'border-honey ring-2 ring-honey'
          : 'border-line hover:border-line-strong hover:bg-honey-wash/40',
      )}
    >
      <FileThumbnail fileId={file.id} filename={file.filename} contentType={file.contentType} />

      <div className="border-t border-line px-3 py-2.5">
        <p className="truncate text-[13px] font-semibold text-ink" title={file.filename}>
          {file.filename}
        </p>

        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="truncate text-[12px] text-faint">
            {formatBytes(file.size)} · {formatDate(file.createdAt)}
          </span>
          <ShareState shared={file.visibility === 'PUBLIC'} />
        </div>
      </div>
    </button>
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
