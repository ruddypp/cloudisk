'use client';

import { useEffect, useRef, useState } from 'react';
import type { DownloadUrlResponse, FileResource, UpdateFileRequest } from '@sfs/contracts';
import { ApiError, apiRequest } from '@/lib/api-client';
import { formatBytes, formatContentType, formatDateTime } from '@/lib/format';
import { usePreview } from '@/lib/use-preview';
import {
  fileGlyphFor,
  CloseIcon,
  DownloadIcon,
  PencilIcon,
  TrashIcon,
} from '@/components/icons';
import { SharePanel } from '@/components/share-panel';
import { useShares } from '@/lib/use-shares';
import { Button, ErrorNote, cx } from '@/components/ui/primitives';

/**
 * Everything you can do to one file, in one place.
 *
 * Neither the grid nor the list carries actions. Putting them here means a file
 * is chosen first and acted on second — which is the order a person thinks in,
 * and which keeps "delete" from ever sitting one pixel away from "open".
 *
 * On a wide screen it is a column beside the files. On a narrow one it rises
 * from the bottom over them, because there is no room for two panes and the
 * file you picked is the only thing that matters at that moment.
 */

interface FileDetailsProps {
  file: FileResource;
  onUpdate: (file: FileResource, patch: UpdateFileRequest) => Promise<FileResource>;
  onDelete: (file: FileResource) => Promise<void>;
  /** Re-reads the file after a link is created, changed or revoked. */
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export function FileDetails({ file, onUpdate, onDelete, onRefresh, onClose }: FileDetailsProps) {
  const { shareFile, setRole, revoke } = useShares();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // A different file selected is a different set of decisions.
  useEffect(() => {
    setConfirmingDelete(false);
    setError(null);
  }, [file.id]);

  // Escape closes, the way it closes anything that sits over the page.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function run(action: () => Promise<unknown>, failureMessage: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      // The caller has already rolled the row back; this explains why.
      setError(failureMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside
      aria-label={`Details for ${file.filename}`}
      className={cx(
        'flex flex-col overflow-hidden border-line bg-surface',
        // Narrow: a sheet over the content, capped so the list stays visible.
        'fixed inset-x-0 bottom-0 z-30 max-h-[75dvh] rounded-t-panel border-t shadow-[0_-8px_32px_rgba(23,22,15,0.14)]',
        // Wide: a column that scrolls with its own content.
        'lg:static lg:z-0 lg:max-h-none lg:rounded-panel lg:border lg:shadow-none',
      )}
    >
      <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <FileName file={file} onUpdate={onUpdate} />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="-mr-1 shrink-0 rounded-control p-1.5 text-muted transition-colors hover:bg-sunken hover:text-ink"
        >
          <CloseIcon className="size-4" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto">
        <Preview file={file} />

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-line px-4 py-4">
          <div>
            <dt className="field-label">Size</dt>
            <dd className="mt-0.5 text-[13px] text-ink">{formatBytes(file.size)}</dd>
          </div>
          <div>
            <dt className="field-label">Type</dt>
            <dd className="mt-0.5 truncate text-[13px] text-ink">
              {formatContentType(file.contentType)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="field-label">Added</dt>
            <dd className="mt-0.5 text-[13px] text-ink">{formatDateTime(file.createdAt)}</dd>
          </div>
        </dl>

        <div className="px-4 py-4">
          {error ? <ErrorNote>{error}</ErrorNote> : null}

          <section>
            <h2 className="text-[13px] font-semibold text-ink">Sharing</h2>

            <div className="mt-3">
              <SharePanel
                share={file.share}
                label="file"
                busy={busy}
                onCreate={(role) =>
                  void run(async () => {
                    await shareFile(file.id, role);
                    await onRefresh();
                  }, 'Could not create a link.')
                }
                onSetRole={(role) =>
                  void run(async () => {
                    if (!file.share) return;
                    await setRole(file.share.id, role);
                    await onRefresh();
                  }, 'Could not change what the link allows.')
                }
                onRevoke={() =>
                  void run(async () => {
                    if (!file.share) return;
                    await revoke(file.share.id);
                    await onRefresh();
                  }, 'Could not turn the link off.')
                }
              />
            </div>
          </section>
        </div>
      </div>

      <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          className="flex-1"
          onClick={() =>
            void run(async () => {
              // A navigation cannot carry the access token, so the signed URL is
              // fetched first and the browser is sent to it.
              const link = await apiRequest<DownloadUrlResponse>(
                `/api/v1/files/${file.id}/download-url`,
              );
              window.location.href = link.url;
            }, 'Could not start the download.')
          }
        >
          <DownloadIcon className="size-4" />
          Download
        </Button>

        {confirmingDelete ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirmingDelete(false)}>
              Keep
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => onDelete(file), 'Could not delete this file.')}
            >
              Delete for good
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${file.filename}`}
            onClick={() => setConfirmingDelete(true)}
          >
            <TrashIcon className="size-4" />
          </Button>
        )}
      </footer>
    </aside>
  );
}

/**
 * The filename, and the one thing a person can change about it.
 *
 * Renaming is the most ordinary act of organising, so it lives on the name
 * itself rather than behind a menu. The server refuses a rename that would
 * change the file's apparent type — `report.pdf` cannot become `report.png` —
 * and that refusal is shown here, next to the field, in the server's own words.
 */
function FileName({
  file,
  onUpdate,
}: {
  file: FileResource;
  onUpdate: (file: FileResource, patch: UpdateFileRequest) => Promise<FileResource>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // A different file was selected while this one was being renamed.
  useEffect(() => {
    setEditing(false);
    setProblem(null);
  }, [file.id]);

  useEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the stem, not the extension: the extension is the part that may
    // not change, so pre-selecting it would invite exactly the edit the server
    // is going to refuse.
    const dot = input.value.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
  }, [editing]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new FormData(event.currentTarget).get('filename');
    const filename = typeof next === 'string' ? next.trim() : '';

    if (filename === '' || filename === file.filename) {
      setEditing(false);
      setProblem(null);
      return;
    }

    setSaving(true);
    setProblem(null);
    try {
      await onUpdate(file, { filename });
      setEditing(false);
    } catch (error) {
      setProblem(
        error instanceof ApiError
          ? (error.fieldError('filename') ?? error.message)
          : 'Could not rename this file.',
      );
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <p className="min-w-0 truncate text-sm font-semibold text-ink" title={file.filename}>
          {file.filename}
        </p>
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`Rename ${file.filename}`}
          className="shrink-0 rounded-control p-1 text-faint transition-colors hover:bg-sunken hover:text-ink"
        >
          <PencilIcon className="size-3.5" />
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="min-w-0 flex-1">
      <label htmlFor="rename-input" className="sr-only">
        Filename
      </label>
      <input
        ref={inputRef}
        id="rename-input"
        name="filename"
        defaultValue={file.filename}
        maxLength={255}
        disabled={saving}
        aria-invalid={problem ? true : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setEditing(false);
            setProblem(null);
          }
        }}
        className={cx(
          'h-8 w-full rounded-control border bg-surface px-2 text-sm font-semibold text-ink',
          problem ? 'border-alert' : 'border-line-strong focus:border-ink',
        )}
      />

      {problem ? <p className="mt-1 text-[12px] text-alert">{problem}</p> : null}

      <div className="mt-1.5 flex gap-1.5">
        <Button type="submit" size="sm" loading={saving}>
          Save
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setEditing(false);
            setProblem(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A large look at the file, when the file is something you can look at. */
function Preview({ file }: { file: FileResource }) {
  const preview = usePreview(file.id, file.contentType);
  const Glyph = fileGlyphFor(file.contentType);

  return (
    <div
      className={cx(
        'flex aspect-[4/3] w-full items-center justify-center overflow-hidden border-b border-line',
        preview.status === 'unsupported' || preview.status === 'unavailable'
          ? 'bg-surface'
          : 'bg-sunken',
      )}
    >
      {preview.status === 'ready' ? (
        // A short-lived signed URL on the storage origin; next/image can
        // neither optimise nor cache it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.url}
          alt={file.filename}
          className="size-full object-contain"
          decoding="async"
        />
      ) : (
        <Glyph
          className={cx('size-14 text-faint', preview.status === 'loading' && 'animate-pulse')}
        />
      )}
    </div>
  );
}
