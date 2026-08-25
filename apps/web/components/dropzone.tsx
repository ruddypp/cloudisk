'use client';

import { useCallback, useRef, useState } from 'react';
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES, type FileVisibility } from '@sfs/contracts';
import { screenFile, type RejectedFile } from '@/lib/upload-manager';
import { Button, cx } from '@/components/ui/primitives';

/**
 * Where files enter the system.
 *
 * Drag-and-drop is the fast path and a file picker is the reliable one, so both
 * are present and neither is hidden behind the other. Files that cannot be
 * accepted are named individually with the reason, rather than the whole drop
 * being refused with a single message.
 */

interface DropzoneProps {
  onFiles: (files: File[], visibility: FileVisibility) => void;
  disabled?: boolean;
}

export function Dropzone({ onFiles, disabled = false }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [shareImmediately, setShareImmediately] = useState(false);

  /**
   * `dragenter`/`dragleave` fire for every child element the pointer crosses, so
   * a boolean flag flickers. Counting depth is the reliable way to know when the
   * pointer has actually left the zone.
   */
  const dragDepth = useRef(0);

  const accept = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;

      const accepted: File[] = [];
      const refused: RejectedFile[] = [];

      for (const file of Array.from(fileList)) {
        const problem = screenFile(file);
        if (problem) refused.push(problem);
        else accepted.push(file);
      }

      setRejected(refused);
      if (accepted.length > 0) {
        onFiles(accepted, shareImmediately ? 'PUBLIC' : 'PRIVATE');
      }
    },
    [onFiles, shareImmediately],
  );

  return (
    <div>
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          if (!disabled) accept(event.dataTransfer.files);
        }}
        className={cx(
          'rounded-panel border border-dashed px-6 py-10 text-center transition-colors',
          dragging ? 'border-petrol bg-petrol-soft' : 'border-line-strong bg-surface',
          disabled && 'opacity-60',
        )}
      >
        <p className="text-sm font-medium text-ink">
          {dragging ? 'Drop to upload' : 'Drag files here'}
        </p>
        <p className="measured mt-1.5 text-[13px] text-faint">
          up to {Math.floor(MAX_FILE_SIZE_BYTES / 1024 / 1024)} MB each
        </p>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="mt-5"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          Choose files
        </Button>

        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ALLOWED_MIME_TYPES.join(',')}
          className="sr-only"
          onChange={(event) => {
            accept(event.target.files);
            // Reset, so choosing the same file twice in a row still fires.
            event.target.value = '';
          }}
        />

        <label className="mt-5 inline-flex cursor-pointer items-center gap-2 text-[13px] text-muted">
          <input
            type="checkbox"
            checked={shareImmediately}
            onChange={(event) => setShareImmediately(event.target.checked)}
            className="size-3.5 accent-[var(--amber)]"
          />
          Make these shareable right away
        </label>
      </div>

      {rejected.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1.5">
          {rejected.map((item) => (
            <li
              key={item.filename}
              className="flex flex-wrap items-baseline gap-x-2 rounded-control border border-wax/30 bg-wax-soft px-3 py-2 text-[13px]"
            >
              <span className="font-medium text-ink">{item.filename}</span>
              <span className="text-wax">{item.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
