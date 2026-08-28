'use client';

import { useState } from 'react';
import type { FileResource } from '@sfs/contracts';
import { useTrash } from '@/lib/use-trash';
import { formatBytes, formatDate } from '@/lib/format';
import { fileGlyphFor, RestoreIcon, TrashBinIcon, TrashIcon } from '@/components/icons';
import { ConfirmDialog } from '@/components/folder-dialogs';
import { Button, ErrorNote, Spinner } from '@/components/ui/primitives';

/**
 * The trash.
 *
 * Deleting has always been reversible in the database; this screen is what
 * makes it reversible for the person who did it. Two actions per row and
 * nothing else — a trash that offered renaming or sharing would be a second
 * file manager for files nobody wants.
 */
export function TrashView({ onRestored }: { onRestored: () => void }) {
  const trash = useTrash(true);
  const [purging, setPurging] = useState<FileResource | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (trash.loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-6 py-16 text-muted">
        <Spinner />
        <span className="text-[13px]">Loading</span>
      </div>
    );
  }

  if (trash.error) {
    return (
      <div className="p-6">
        <ErrorNote>{trash.error}</ErrorNote>
      </div>
    );
  }

  if (trash.items.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <TrashBinIcon className="mx-auto size-8 text-faint" />
        <p className="mt-3 text-sm font-semibold text-ink">The trash is empty</p>
        <p className="mx-auto mt-1.5 max-w-xs text-[13px] text-muted">
          Deleted files wait here for 30 days before they are removed for good.
        </p>
      </div>
    );
  }

  return (
    <>
      {error ? (
        <div className="px-4 pt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}

      <ul className="divide-y divide-line">
        {trash.items.map((file) => {
          const Glyph = fileGlyphFor(file.contentType);

          return (
            <li key={file.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
              <Glyph className="size-5 shrink-0 text-faint" />

              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-ink" title={file.filename}>
                  {file.filename}
                </p>
                <p className="text-[12px] text-faint">
                  {formatBytes(file.size)} · added {formatDate(file.createdAt)}
                </p>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void trash
                    .restore(file)
                    .then(onRestored)
                    .catch(() => setError('Could not put that file back.'))
                }
              >
                <RestoreIcon className="size-4" />
                Restore
              </Button>

              <button
                type="button"
                aria-label={`Delete ${file.filename} for good`}
                onClick={() => setPurging(file)}
                className="rounded-control p-1.5 text-faint transition-colors hover:bg-alert-wash hover:text-alert"
              >
                <TrashIcon className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>

      {purging ? (
        <ConfirmDialog
          open
          title={`Delete "${purging.filename}" for good?`}
          description="This cannot be undone. The file and its contents are removed permanently."
          confirmLabel="Delete for good"
          onConfirm={() => trash.purge(purging)}
          onClose={() => setPurging(null)}
        />
      ) : null}
    </>
  );
}
