'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ALLOWED_MIME_TYPES,
  type SharedFileResource,
  type SharedFolderResource,
  type SharedView,
} from '@sfs/contracts';
import { API_BASE_URL } from '@/lib/config';
import { ApiError, apiRequest } from '@/lib/api-client';
import { formatBytes, formatDate } from '@/lib/format';
import { screenFile, UploadManager, shareEndpoints, type UploadTask } from '@/lib/upload-manager';
import { ConfirmDialog, FolderNameDialog } from '@/components/folder-dialogs';
import {
  ChevronRightIcon,
  DownloadIcon,
  fileGlyphFor,
  FolderIcon,
  NewFolderIcon,
  PencilIcon,
  TrashIcon,
  UploadIcon,
} from '@/components/icons';
import { ReportFile } from '@/components/report-file';
import { Button, ErrorNote, Spinner, cx } from '@/components/ui/primitives';

/**
 * A shared folder, browsed by someone who may have no account at all.
 *
 * Everything on this screen is driven by `permissions`, which the server sends
 * with the folder. The client never decides what a link may do — it draws the
 * controls the server says exist, and the server checks again on every request.
 * A viewer and an editor run exactly the same code; only the answer differs.
 *
 * The first view is rendered on the server and handed in as `initial`, so
 * someone opening this from a chat app on a phone sees the contents before any
 * JavaScript has run.
 */
export function SharedFolder({ token, initial }: { token: string; initial: SharedView }) {
  const [view, setView] = useState(initial);
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [naming, setNaming] = useState(false);
  const [renaming, setRenaming] = useState<SharedFileResource | SharedFolderResource | null>(null);
  const [deleting, setDeleting] = useState<
    { kind: 'file' | 'folder'; id: string; name: string } | null
  >(null);

  const contents = view.contents;
  const can = view.permissions;

  const load = useCallback(
    async (target?: string) => {
      setLoading(true);
      setError(null);
      try {
        const query = target ? `?folderId=${target}` : '';
        setView(await apiRequest<SharedView>(`/api/v1/shares/${token}${query}`, {
          authenticated: false,
        }));
      } catch (caught) {
        setError(
          caught instanceof ApiError ? caught.message : 'This link is no longer available.',
        );
      } finally {
        setLoading(false);
      }
    },
    [token],
  );

  const reload = useCallback(() => void load(folderId), [load, folderId]);

  /*
    The upload queue is built once and pointed at the share endpoints. It is the
    same manager the dashboard uses — same concurrency, same progress, same
    cancellation — because the only thing that differs about uploading through a
    link is the two URLs it posts to.
  */
  const managerRef = useRef<UploadManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new UploadManager(
      { onChange: setUploads, onCompleted: () => reload() },
      shareEndpoints(token),
    );
  }
  const manager = managerRef.current;

  useEffect(() => {
    if (!uploads.some((task) => task.status === 'done')) return;
    const timer = setTimeout(() => manager.dismissSettled(), 1200);
    return () => clearTimeout(timer);
  }, [uploads, manager]);

  const fileInput = useRef<HTMLInputElement>(null);

  function pickFiles(list: FileList | null) {
    const accepted: File[] = [];
    const refused: string[] = [];

    for (const file of Array.from(list ?? [])) {
      const problem = screenFile(file);
      if (problem) refused.push(`${problem.filename} — ${problem.reason}`);
      else accepted.push(file);
    }

    setError(refused.length > 0 ? refused.join('. ') : null);
    if (accepted.length > 0) manager.enqueue(accepted, 'PRIVATE', contents?.folder.id);
  }

  if (!contents) return null;

  const active = uploads.filter((task) => task.status !== 'done' && task.status !== 'cancelled');

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-honey-strong">
            Shared with you
          </p>
          <h1 className="mt-1 break-words text-xl font-bold tracking-tight text-ink">
            {view.name}
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            {view.ownerDisplayName ? `From ${view.ownerDisplayName} · ` : ''}
            {can.canUpload
              ? 'You can add, rename and delete things here.'
              : 'You can open and download what is here.'}
          </p>
        </div>

        {can.canUpload ? (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => fileInput.current?.click()}>
              <UploadIcon className="size-4" />
              Upload
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setNaming(true)}>
              <NewFolderIcon className="size-4" />
              New folder
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ALLOWED_MIME_TYPES.join(',')}
              className="sr-only"
              onChange={(event) => {
                pickFiles(event.target.files);
                event.target.value = '';
              }}
            />
          </div>
        ) : null}
      </header>

      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <nav aria-label="Folder path" className="flex flex-wrap items-center gap-0.5 text-sm">
        <Crumb
          label={view.name}
          onClick={() => {
            setFolderId(undefined);
            void load(undefined);
          }}
          current={contents.path.length === 0}
        />
        {contents.path.slice(1).map((crumb) => (
          <span key={crumb.id} className="flex items-center gap-0.5">
            <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
            <Crumb
              label={crumb.name}
              onClick={() => {
                setFolderId(crumb.id);
                void load(crumb.id);
              }}
              current={false}
            />
          </span>
        ))}
        {contents.path.length > 0 ? (
          <span className="flex items-center gap-0.5">
            <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
            <Crumb label={contents.folder.name} onClick={() => undefined} current />
          </span>
        ) : null}
      </nav>

      <section className="overflow-hidden rounded-panel border border-line bg-surface">
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-6 py-16 text-muted">
            <Spinner />
            <span className="text-[13px]">Loading</span>
          </div>
        ) : contents.folders.length === 0 &&
          contents.files.length === 0 &&
          active.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <FolderIcon className="mx-auto size-8 text-faint" />
            <p className="mt-3 text-sm font-semibold text-ink">Nothing here yet</p>
            <p className="mt-1.5 text-[13px] text-muted">
              {can.canUpload
                ? 'Upload something to get started.'
                : 'The person who shared this has not added anything.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {contents.folders.map((folder) => (
              <li key={folder.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                <button
                  type="button"
                  onClick={() => {
                    setFolderId(folder.id);
                    void load(folder.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <FolderIcon className="size-5 shrink-0 text-faint" />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-ink">
                      {folder.name}
                    </span>
                    <span className="block text-[12px] text-faint">
                      {folder.itemCount === 0 ? 'Empty' : `${folder.itemCount} items`}
                    </span>
                  </span>
                </button>

                {can.canRename ? (
                  <RowAction label={`Rename ${folder.name}`} onClick={() => setRenaming(folder)}>
                    <PencilIcon className="size-3.5" />
                  </RowAction>
                ) : null}
                {can.canDelete ? (
                  <RowAction
                    label={`Delete ${folder.name}`}
                    danger
                    onClick={() =>
                      setDeleting({ kind: 'folder', id: folder.id, name: folder.name })
                    }
                  >
                    <TrashIcon className="size-3.5" />
                  </RowAction>
                ) : null}
              </li>
            ))}

            {contents.files.map((file) => {
              const Glyph = fileGlyphFor(file.contentType);

              return (
                <li key={file.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                  <Glyph className="size-5 shrink-0 text-faint" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink" title={file.filename}>
                      {file.filename}
                    </p>
                    <p className="text-[12px] text-faint">
                      {formatBytes(file.size)} · {formatDate(file.createdAt)}
                    </p>
                  </div>

                  {/*
                    A plain anchor. The API answers with a redirect to a
                    short-lived storage URL and the browser handles the transfer
                    itself, so a large download does not depend on this page
                    staying open.
                  */}
                  <a
                    href={`${API_BASE_URL}/api/v1/shares/${token}/files/${file.id}/download`}
                    aria-label={`Download ${file.filename}`}
                    className="rounded-control p-1.5 text-faint transition-colors hover:bg-sunken hover:text-ink"
                  >
                    <DownloadIcon className="size-4" />
                  </a>

                  {can.canRename ? (
                    <RowAction label={`Rename ${file.filename}`} onClick={() => setRenaming(file)}>
                      <PencilIcon className="size-3.5" />
                    </RowAction>
                  ) : null}
                  {can.canDelete ? (
                    <RowAction
                      label={`Delete ${file.filename}`}
                      danger
                      onClick={() =>
                        setDeleting({ kind: 'file', id: file.id, name: file.filename })
                      }
                    >
                      <TrashIcon className="size-3.5" />
                    </RowAction>
                  ) : null}
                </li>
              );
            })}

            {active.map((task) => (
              <li key={task.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                <Spinner className="size-4 text-honey-strong" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] text-ink">{task.filename}</p>
                  <p className="text-[12px] text-faint">
                    {task.status === 'failed' ? task.error : `${task.progress}%`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="border-t border-line pt-4">
        <ReportFile token={token} label="folder" />
      </div>

      {naming ? (
        <FolderNameDialog
          open
          onSubmit={async (name) => {
            await apiRequest(`/api/v1/shares/${token}/folders`, {
              method: 'POST',
              authenticated: false,
              body: { name, parentId: contents.folder.id },
            });
            reload();
          }}
          onClose={() => setNaming(false)}
        />
      ) : null}

      {renaming ? (
        <FolderNameDialog
          open
          initialName={'filename' in renaming ? renaming.filename : renaming.name}
          onSubmit={async (name) => {
            const isFile = 'filename' in renaming;
            await apiRequest(
              `/api/v1/shares/${token}/${isFile ? 'files' : 'folders'}/${renaming.id}`,
              {
                method: 'PATCH',
                authenticated: false,
                body: isFile ? { filename: name } : { name },
              },
            );
            reload();
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          open
          title={`Delete "${deleting.name}"?`}
          description={
            deleting.kind === 'folder'
              ? 'Everything inside it goes too.'
              : 'This removes it for everyone with the link, including the person who shared it.'
          }
          confirmLabel="Delete"
          onConfirm={async () => {
            await apiRequest(
              `/api/v1/shares/${token}/${deleting.kind === 'file' ? 'files' : 'folders'}/${deleting.id}`,
              { method: 'DELETE', authenticated: false },
            );
            reload();
          }}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}

function Crumb({
  label,
  onClick,
  current,
}: {
  label: string;
  onClick: () => void;
  current: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? 'page' : undefined}
      disabled={current}
      className={cx(
        'max-w-[12rem] truncate rounded-control px-2 py-1 text-left transition-colors',
        current ? 'font-semibold text-ink' : 'text-muted hover:bg-sunken hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

function RowAction({
  label,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cx(
        'rounded-control p-1.5 text-faint transition-colors',
        danger ? 'hover:bg-alert-wash hover:text-alert' : 'hover:bg-sunken hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}
