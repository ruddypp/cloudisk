'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FileSortField, FileVisibility } from '@sfs/contracts';
import { useAuth } from '@/lib/auth-context';
import { useFiles } from '@/lib/use-files';
import { UploadManager, type UploadTask } from '@/lib/upload-manager';
import { Dropzone } from '@/components/dropzone';
import { UploadTray } from '@/components/upload-tray';
import { FileTable } from '@/components/file-table';
import { QuotaMeter } from '@/components/quota-meter';
import { Button, ErrorNote, Panel, Spinner, cx } from '@/components/ui/primitives';

/**
 * The signed-in screen.
 *
 * A single view, because the product has one job: see your files, add to them,
 * and decide which ones other people can reach. Anything that would have been a
 * second page — a file detail view, a share dialog — is instead expressed in
 * the row itself, so a decision about sharing is made in front of the file it
 * concerns.
 */
export default function DashboardPage() {
  const router = useRouter();
  const { status, user, storage, signOut, refreshUsage } = useAuth();

  const files = useFiles(status === 'authenticated');
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  /**
   * One manager for the life of the screen.
   *
   * It holds in-flight XHRs, so recreating it on a re-render would orphan
   * uploads that are already running.
   */
  const managerRef = useRef<UploadManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new UploadManager({
      onChange: setUploads,
      onCompleted: (file) => {
        files.prepend(file);
        void refreshUsage();
      },
    });
  }
  const manager = managerRef.current;

  const handleFiles = useCallback(
    (selected: File[], visibility: FileVisibility) => {
      setActionError(null);
      manager.enqueue(selected, visibility);
    },
    [manager],
  );

  const handleSort = useCallback(
    (field: FileSortField) => {
      files.setQuery((current) => ({
        ...current,
        sortBy: field,
        // Clicking the active column flips direction; a new column starts in the
        // order that is useful for it — newest first, largest first, A to Z.
        sortOrder:
          current.sortBy === field
            ? current.sortOrder === 'asc'
              ? 'desc'
              : 'asc'
            : field === 'filename'
              ? 'asc'
              : 'desc',
      }));
    },
    [files],
  );

  const sharedCount = useMemo(
    () => files.files.filter((file) => file.visibility === 'PUBLIC').length,
    [files.files],
  );

  if (status !== 'authenticated') {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        <Spinner />
        <span className="sr-only">Loading your files</span>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-line bg-paper/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-petrol" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">Vault</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-[13px] text-muted sm:inline">
              {user?.displayName ?? user?.email}
            </span>
            <Button variant="secondary" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:py-10">
        <div className="flex flex-col gap-6 lg:sticky lg:top-24 lg:self-start">
          <Panel className="p-4">
            <QuotaMeter usage={storage} />
          </Panel>

          <Dropzone onFiles={handleFiles} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <UploadTray
            tasks={uploads}
            onCancel={(id) => manager.cancel(id)}
            onDismiss={(id) => manager.dismiss(id)}
            onDismissSettled={() => manager.dismissSettled()}
          />

          {actionError ? <ErrorNote>{actionError}</ErrorNote> : null}

          <Panel className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
              <div className="min-w-0 flex-1">
                <label htmlFor="file-search" className="sr-only">
                  Search your files by name
                </label>
                <input
                  id="file-search"
                  type="search"
                  placeholder="Search by name"
                  value={files.query.search}
                  onChange={(event) =>
                    files.setQuery((current) => ({ ...current, search: event.target.value }))
                  }
                  className="h-9 w-full max-w-xs rounded-control border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint focus:border-petrol"
                />
              </div>

              <div className="flex items-center gap-1" role="group" aria-label="Filter by access">
                {(['ALL', 'PRIVATE', 'PUBLIC'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={files.query.visibility === option}
                    onClick={() =>
                      files.setQuery((current) => ({ ...current, visibility: option }))
                    }
                    className={cx(
                      'eyebrow rounded-control px-2.5 py-1.5 transition-colors',
                      files.query.visibility === option
                        ? 'bg-sunken text-ink'
                        : 'text-faint hover:text-muted',
                    )}
                  >
                    {option === 'ALL' ? 'All' : option === 'PRIVATE' ? 'Private' : 'Shared'}
                  </button>
                ))}
              </div>
            </div>

            {files.error ? (
              <div className="flex flex-col items-start gap-3 p-6">
                <ErrorNote>{files.error}</ErrorNote>
                <Button variant="secondary" size="sm" onClick={files.reload}>
                  Try again
                </Button>
              </div>
            ) : files.loading ? (
              <SkeletonRows />
            ) : files.files.length === 0 ? (
              <EmptyState query={files.query.search} filtered={files.query.visibility !== 'ALL'} />
            ) : (
              <div
                // `overflow-y-hidden` is deliberate: setting only `overflow-x`
                // promotes the other axis to `auto` under CSS rules, which puts
                // a vertical scrollbar on a container whose height already fits
                // its content.
                className="overflow-x-auto overflow-y-hidden"
              >
                <FileTable
                  files={files.files}
                  sortBy={files.query.sortBy}
                  sortOrder={files.query.sortOrder}
                  onSort={handleSort}
                  onUpdate={files.update}
                  onDelete={async (file) => {
                    await files.remove(file);
                    void refreshUsage();
                  }}
                  onError={setActionError}
                />
              </div>
            )}

            {files.hasMore ? (
              <div className="border-t border-line p-3 text-center">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={files.loadingMore}
                  onClick={() => void files.loadMore()}
                >
                  Load more
                </Button>
              </div>
            ) : null}
          </Panel>

          {sharedCount > 0 ? (
            <p className="text-[13px] text-muted">
              <span className="measured text-amber">{sharedCount}</span>{' '}
              {sharedCount === 1 ? 'file on this page is' : 'files on this page are'} reachable by
              anyone with the link.
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="flex flex-col gap-3 p-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex items-center gap-4">
          <div className="h-4 flex-1 animate-pulse rounded bg-sunken" />
          <div className="h-4 w-16 animate-pulse rounded bg-sunken" />
          <div className="h-4 w-20 animate-pulse rounded bg-sunken" />
        </div>
      ))}
      <span className="sr-only">Loading files</span>
    </div>
  );
}

/** An empty screen is an instruction, not an apology. */
function EmptyState({ query, filtered }: { query: string; filtered: boolean }) {
  if (query || filtered) {
    return (
      <div className="px-6 py-14 text-center">
        <p className="text-sm font-medium text-ink">Nothing matches</p>
        <p className="mt-1.5 text-[13px] text-muted">
          {query ? (
            <>
              No file is named like <span className="measured text-ink">{query}</span>.
            </>
          ) : (
            'No file has that access setting yet.'
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="px-6 py-14 text-center">
      <p className="text-sm font-medium text-ink">No files yet</p>
      <p className="mt-1.5 text-[13px] text-muted">
        Drop a file into the box on the left, or choose one from your computer.
      </p>
    </div>
  );
}
