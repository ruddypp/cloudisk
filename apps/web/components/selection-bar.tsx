'use client';

import { CloseIcon, DownloadIcon, LinkIcon, TrashIcon } from '@/components/icons';
import { Button } from '@/components/ui/primitives';

/**
 * What replaces the toolbar once something is selected.
 *
 * The count comes first, because the question a selection bar has to answer is
 * "how many, and of what" before it offers to do anything to them. Sharing is
 * offered only for a single file: a link points at one thing, and a button that
 * silently acted on the first of nine would be worse than no button.
 */
export function SelectionBar({
  fileCount,
  folderCount,
  canShare,
  onDownload,
  onShare,
  onDelete,
  onClear,
}: {
  fileCount: number;
  folderCount: number;
  canShare: boolean;
  onDownload: () => void;
  onShare: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const total = fileCount + folderCount;

  return (
    <div className="flex items-center gap-2 border-b border-line bg-honey-wash px-3 py-2 sm:px-4">
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear selection"
        className="rounded-control p-1.5 text-muted transition-colors hover:bg-surface hover:text-ink"
      >
        <CloseIcon className="size-4" />
      </button>

      <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
        {total} selected
        {folderCount > 0 && fileCount > 0
          ? ` · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}, ${folderCount} ${
              folderCount === 1 ? 'folder' : 'folders'
            }`
          : ''}
      </p>

      {fileCount > 0 ? (
        <Button variant="ghost" size="sm" onClick={onDownload}>
          <DownloadIcon className="size-4" />
          <span className="hidden sm:inline">Download</span>
        </Button>
      ) : null}

      {canShare ? (
        <Button variant="ghost" size="sm" onClick={onShare}>
          <LinkIcon className="size-4" />
          <span className="hidden sm:inline">Share</span>
        </Button>
      ) : null}

      <Button variant="danger" size="sm" onClick={onDelete}>
        <TrashIcon className="size-4" />
        <span className="hidden sm:inline">Move to trash</span>
      </Button>
    </div>
  );
}
