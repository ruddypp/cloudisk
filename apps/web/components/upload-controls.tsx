'use client';

import { useCallback, useRef, useState } from 'react';
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES, type FileVisibility } from '@sfs/contracts';
import { screenFile, type RejectedFile } from '@/lib/upload-manager';
import { isExternalUpload } from '@/lib/dnd';
import { UploadIcon } from '@/components/icons';
import { Button, cx } from '@/components/ui/primitives';

/**
 * The two ways files get in.
 *
 * A button, because it always works and is the only option on a phone, and the
 * whole file area as a drop target, because that is what people try first on a
 * desktop. Neither is hidden behind the other.
 */

export interface UploadIntake {
  onFiles: (files: File[], visibility: FileVisibility) => void;
  onRejected: (rejected: RejectedFile[]) => void;
}

/** Screens a browser FileList and hands the survivors to the upload manager. */
function intake(fileList: FileList | null, { onFiles, onRejected }: UploadIntake) {
  if (!fileList || fileList.length === 0) return;

  const accepted: File[] = [];
  const refused: RejectedFile[] = [];

  for (const file of Array.from(fileList)) {
    const problem = screenFile(file);
    if (problem) refused.push(problem);
    else accepted.push(file);
  }

  onRejected(refused);
  // Everything starts private. Sharing is a decision made per file, in front of
  // the file, once it exists.
  if (accepted.length > 0) onFiles(accepted, 'PRIVATE');
}

export function UploadButton({
  onFiles,
  onRejected,
  className,
}: UploadIntake & { className?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <Button className={cx('w-full', className)} onClick={() => inputRef.current?.click()}>
        <UploadIcon className="size-4" />
        Upload files
      </Button>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ALLOWED_MIME_TYPES.join(',')}
        className="sr-only"
        onChange={(event) => {
          intake(event.target.files, { onFiles, onRejected });
          // Reset, so picking the same file twice in a row still fires.
          event.target.value = '';
        }}
      />
    </>
  );
}

/**
 * Wraps the file area and accepts a drop anywhere inside it.
 *
 * `dragenter` and `dragleave` fire for every child the pointer crosses, so a
 * boolean flickers as it moves over tiles. Counting depth is what makes the
 * overlay steady.
 */
export function DropTarget({
  onFiles,
  onRejected,
  className,
  children,
  onBackgroundClick,
  onBackgroundContextMenu,
}: UploadIntake & {
  className?: string;
  children: React.ReactNode;
  /** Clicking the area around the files, which clears a selection. */
  onBackgroundClick?: () => void;
  onBackgroundContextMenu?: (event: React.MouseEvent) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const end = useCallback(() => {
    depth.current = 0;
    setDragging(false);
  }, []);

  return (
    <div
      onDragEnter={(event) => {
        // A file being moved between folders is dragged over this same area.
        // Only a drag carrying files from outside the browser is an upload.
        if (!isExternalUpload(event)) return;
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (isExternalUpload(event)) event.preventDefault();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        depth.current -= 1;
        if (depth.current <= 0) setDragging(false);
      }}
      onDrop={(event) => {
        if (!isExternalUpload(event)) return;
        event.preventDefault();
        end();
        intake(event.dataTransfer.files, { onFiles, onRejected });
      }}
      onClick={(event) => {
        // Only the padding around the list, never a click that started on a
        // tile — those select, and clearing the selection they just made would
        // make the whole grid feel unresponsive.
        if (event.target === event.currentTarget) onBackgroundClick?.();
      }}
      onContextMenu={onBackgroundContextMenu}
      className={cx('relative', className)}
    >
      {children}

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-panel border-2 border-dashed border-honey bg-honey-wash/85">
          <div className="text-center">
            <UploadIcon className="mx-auto size-8 text-honey-strong" />
            <p className="mt-2 text-sm font-semibold text-ink">Drop to upload</p>
            <p className="mt-0.5 text-[12px] text-muted">
              Up to {Math.floor(MAX_FILE_SIZE_BYTES / 1024 / 1024)} MB per file
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
