'use client';

import { useState } from 'react';
import { FOLDER_ROOT, type FolderContents, type FolderRef } from '@sfs/contracts';
import { draggedFileId, isFileMove } from '@/lib/dnd';
import { ChevronRightIcon } from '@/components/icons';
import { cx } from '@/components/ui/primitives';

/**
 * Where you are, and every way back.
 *
 * The whole path is clickable rather than only the step above, because the way
 * out of a deep folder is usually not one level up — it is back to somewhere
 * you recognise.
 */
export function Breadcrumb({
  contents,
  onOpen,
  onMoveFile,
}: {
  contents: FolderContents | null;
  onOpen: (ref: FolderRef) => void;
  /** A crumb is also a drop target: it is how a file gets back out of a folder. */
  onMoveFile: (fileId: string, folderId: FolderRef) => void;
}) {
  const path = contents?.path ?? [];
  const current = contents?.folder ?? null;

  return (
    <nav aria-label="Folder path" className="flex min-w-0 items-center gap-0.5 text-sm">
      <Crumb
        label="My files"
        onClick={() => onOpen(FOLDER_ROOT)}
        onDropFile={(fileId) => onMoveFile(fileId, FOLDER_ROOT)}
        current={current === null}
      />

      {path.map((crumb) => (
        <span key={crumb.id} className="flex min-w-0 items-center gap-0.5">
          <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
          <Crumb
            label={crumb.name}
            onClick={() => onOpen(crumb.id)}
            onDropFile={(fileId) => onMoveFile(fileId, crumb.id)}
            current={false}
          />
        </span>
      ))}

      {current ? (
        <span className="flex min-w-0 items-center gap-0.5">
          <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
          <Crumb label={current.name} onClick={() => onOpen(current.id)} current />
        </span>
      ) : null}
    </nav>
  );
}

function Crumb({
  label,
  onClick,
  onDropFile,
  current,
}: {
  label: string;
  onClick: () => void;
  onDropFile?: (fileId: string) => void;
  current: boolean;
}) {
  const [over, setOver] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      onDragOver={(event) => {
        // The crumb you are standing on is not somewhere to move to.
        if (!onDropFile || !isFileMove(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!onDropFile || !isFileMove(event)) return;
        event.preventDefault();
        setOver(false);
        const fileId = draggedFileId(event);
        if (fileId) onDropFile(fileId);
      }}
      // The last crumb is where you already are, so it is marked as the current
      // location rather than dressed up as somewhere to go.
      aria-current={current ? 'page' : undefined}
      className={cx(
        'max-w-[12rem] truncate rounded-control px-2 py-1 transition-colors',
        current ? 'font-semibold text-ink' : 'text-muted hover:bg-sunken hover:text-ink',
        over && 'bg-honey-wash text-ink ring-1 ring-honey',
      )}
    >
      {label}
    </button>
  );
}
