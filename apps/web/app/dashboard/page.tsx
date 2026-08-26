'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FileSortField, FileVisibility } from '@sfs/contracts';
import { useAuth } from '@/lib/auth-context';
import { useFiles } from '@/lib/use-files';
import { UploadManager, type RejectedFile, type UploadTask } from '@/lib/upload-manager';
import { DropTarget, UploadButton } from '@/components/upload-controls';
import { FileGrid } from '@/components/file-grid';
import { FileList } from '@/components/file-list';
import { FileDetails } from '@/components/file-details';
import { QuotaMeter } from '@/components/quota-meter';
import { GridIcon, ListIcon, SearchIcon, UploadIcon } from '@/components/icons';
import { Wordmark } from '@/components/wordmark';
import { Button, ErrorNote, Spinner, cx } from '@/components/ui/primitives';

/**
 * The signed-in screen.
 *
 * One page, three regions: a bar to search from, a rail to filter by, and the
 * files themselves. Picking a file opens a details panel — beside the files on
 * a wide screen, over them on a narrow one — and every action lives there.
 *
 * The layout is the familiar one on purpose. People arrive here already knowing
 * what they want to do, and an unfamiliar arrangement would cost them time
 * without buying anything.
 */

type ViewMode = 'grid' | 'list';

/** The orderings worth offering, each with the direction that makes it useful. */
const SORT_CHOICES = [
  { value: 'createdAt:desc', label: 'Newest first' },
  { value: 'createdAt:asc', label: 'Oldest first' },
  { value: 'filename:asc', label: 'Name A–Z' },
  { value: 'filename:desc', label: 'Name Z–A' },
  { value: 'size:desc', label: 'Largest first' },
  { value: 'size:asc', label: 'Smallest first' },
] as const;

const FILTERS = [
  { value: 'ALL', label: 'All files' },
  { value: 'PRIVATE', label: 'Private' },
  { value: 'PUBLIC', label: 'Shared' },
] as const;

export default function DashboardPage() {
  const router = useRouter();
  const { status, user, storage, signOut, refreshUsage } = useAuth();

  const files = useFiles(status === 'authenticated');
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('grid');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  /**
   * One manager for the life of the screen. It holds in-flight XHRs, so
   * rebuilding it on a render would orphan uploads that are already running.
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

  // A finished upload clears itself, so the grid settles back to just files.
  useEffect(() => {
    if (!uploads.some((task) => task.status === 'done')) return;
    const timer = setTimeout(() => manager.dismissSettled(), 1200);
    return () => clearTimeout(timer);
  }, [uploads, manager]);

  const handleSort = useCallback(
    (field: FileSortField) => {
      files.setQuery((current) => ({
        ...current,
        sortBy: field,
        // The active column flips; a new column opens the way that column is
        // useful — newest first, largest first, A to Z.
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

  const selectedFile = useMemo(
    () => files.files.find((file) => file.id === selectedId) ?? null,
    [files.files, selectedId],
  );

  // Uploads still in motion. Finished ones belong to the file list.
  const activeUploads = useMemo(
    () => uploads.filter((task) => task.status !== 'done' && task.status !== 'cancelled'),
    [uploads],
  );

  if (status !== 'authenticated') {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        <Spinner />
        <span className="sr-only">Loading your files</span>
      </div>
    );
  }

  const intake = { onFiles: handleFiles, onRejected: setRejected };
  const activeFilter = FILTERS.find((filter) => filter.value === files.query.visibility);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 sm:gap-6 sm:px-6">
          <Wordmark />

          <div className="relative min-w-0 flex-1 sm:max-w-xl">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <label htmlFor="file-search" className="sr-only">
              Search your files by name
            </label>
            <input
              id="file-search"
              type="search"
              placeholder="Search files"
              value={files.query.search}
              onChange={(event) =>
                files.setQuery((current) => ({ ...current, search: event.target.value }))
              }
              className="h-10 w-full rounded-full border border-transparent bg-sunken pl-9 pr-4 text-sm text-ink transition-colors placeholder:text-faint focus:border-line-strong focus:bg-surface"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-[13px] text-muted lg:inline">
              {user?.displayName ?? user?.email}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1600px] gap-6 px-4 py-5 sm:px-6 lg:py-7">
        {/*
          The rail: upload, filters, and how much room is left.

          Pinned, so the storage meter stays in view no matter how far the file
          list runs. A quota you have to scroll to find is a quota you discover
          by hitting it.
        */}
        <aside className="hidden w-56 shrink-0 flex-col gap-6 lg:sticky lg:top-[5.5rem] lg:flex lg:h-[calc(100dvh-7.5rem)]">
          <UploadButton {...intake} />

          <nav aria-label="Filter files" className="flex flex-col gap-0.5">
            {FILTERS.map((filter) => (
              <FilterLink
                key={filter.value}
                label={filter.label}
                active={files.query.visibility === filter.value}
                onClick={() =>
                  files.setQuery((current) => ({ ...current, visibility: filter.value }))
                }
              />
            ))}
          </nav>

          <div className="mt-auto border-t border-line pt-4">
            <QuotaMeter usage={storage} />
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Narrow screens get the rail's contents inline. */}
          <div className="flex flex-wrap items-center gap-2 lg:hidden">
            <UploadButton {...intake} className="w-auto" />
            <div className="flex flex-1 gap-1 overflow-x-auto">
              {FILTERS.map((filter) => (
                <FilterChip
                  key={filter.value}
                  label={filter.label}
                  active={files.query.visibility === filter.value}
                  onClick={() =>
                    files.setQuery((current) => ({ ...current, visibility: filter.value }))
                  }
                />
              ))}
            </div>
          </div>

          {rejected.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {rejected.map((item) => (
                <li key={item.filename}>
                  <ErrorNote>
                    <span className="font-semibold">{item.filename}</span> — {item.reason}
                  </ErrorNote>
                </li>
              ))}
            </ul>
          ) : null}

          {actionError ? <ErrorNote>{actionError}</ErrorNote> : null}

          <DropTarget {...intake} className="min-h-0 flex-1">
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 sm:px-4">
                <h1 className="text-sm font-semibold text-ink">
                  {activeFilter?.label ?? 'All files'}
                </h1>

                <div className="flex items-center gap-2">
                  {/*
                    Sorting used to live only in the list view's column headers,
                    which meant switching to the grid silently took the ability
                    away. It belongs to the collection, not to one way of drawing
                    it, so it sits here and the column headers stay as a second
                    way to reach the same state.
                  */}
                  <label htmlFor="file-sort" className="sr-only">
                    Sort files
                  </label>
                  <select
                    id="file-sort"
                    value={`${files.query.sortBy}:${files.query.sortOrder}`}
                    onChange={(event) => {
                      const [sortBy, sortOrder] = event.target.value.split(':');
                      files.setQuery((current) => ({
                        ...current,
                        sortBy: (sortBy ?? 'createdAt') as FileSortField,
                        sortOrder: sortOrder === 'asc' ? 'asc' : 'desc',
                      }));
                    }}
                    className="h-9 rounded-control border border-line bg-surface px-2 text-[13px] text-muted transition-colors hover:text-ink"
                  >
                    {SORT_CHOICES.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>

                  <div
                    className="flex items-center gap-0.5"
                    role="group"
                    aria-label="Change how files are shown"
                  >
                    <ViewToggle
                      label="Grid view"
                      active={view === 'grid'}
                      onClick={() => setView('grid')}
                    >
                      <GridIcon className="size-4" />
                    </ViewToggle>
                    <ViewToggle
                      label="List view"
                      active={view === 'list'}
                      onClick={() => setView('list')}
                    >
                      <ListIcon className="size-4" />
                    </ViewToggle>
                  </div>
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
                <Skeleton view={view} />
              ) : files.files.length === 0 && activeUploads.length === 0 ? (
                <EmptyState
                  query={files.query.search}
                  filtered={files.query.visibility !== 'ALL'}
                />
              ) : view === 'grid' ? (
                <FileGrid
                  files={files.files}
                  uploads={activeUploads}
                  selectedId={selectedId}
                  onSelect={(file) => setSelectedId(file.id)}
                />
              ) : (
                <div className="overflow-x-auto overflow-y-hidden">
                  <FileList
                    files={files.files}
                    uploads={activeUploads}
                    selectedId={selectedId}
                    sortBy={files.query.sortBy}
                    sortOrder={files.query.sortOrder}
                    onSort={handleSort}
                    onSelect={(file) => setSelectedId(file.id)}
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
                    Show more
                  </Button>
                </div>
              ) : null}
            </section>
          </DropTarget>

          {/* The rail's storage meter, for screens that have no rail. */}
          <div className="lg:hidden">
            <QuotaMeter usage={storage} />
          </div>
        </main>

        {selectedFile ? (
          <div className="lg:w-80 lg:shrink-0">
            <div className="lg:sticky lg:top-24">
              <FileDetails
                file={selectedFile}
                onUpdate={files.update}
                onDelete={async (file) => {
                  await files.remove(file);
                  setSelectedId(null);
                  void refreshUsage();
                }}
                onClose={() => setSelectedId(null)}
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function FilterLink({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cx(
        'rounded-full px-3.5 py-2 text-left text-[13px] font-medium transition-colors',
        active ? 'bg-honey-wash text-ink' : 'text-muted hover:bg-sunken hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors',
        active
          ? 'bg-honey-wash text-ink'
          : 'border border-line text-muted hover:bg-sunken hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

function ViewToggle({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'rounded-control p-2 transition-colors',
        active ? 'bg-honey-wash text-ink' : 'text-faint hover:bg-sunken hover:text-muted',
      )}
    >
      {children}
    </button>
  );
}

function Skeleton({ view }: { view: ViewMode }) {
  if (view === 'list') {
    return (
      <div className="flex flex-col gap-3 p-4" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex items-center gap-3">
            <div className="size-10 animate-pulse rounded-control bg-sunken" />
            <div className="h-3.5 flex-1 animate-pulse rounded bg-sunken" />
            <div className="hidden h-3.5 w-16 animate-pulse rounded bg-sunken sm:block" />
          </div>
        ))}
        <span className="sr-only">Loading files</span>
      </div>
    );
  }

  return (
    <div
      className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4 lg:grid-cols-4 xl:grid-cols-5"
      aria-hidden="true"
    >
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="overflow-hidden rounded-tile border border-line">
          <div className="aspect-[4/3] animate-pulse bg-sunken" />
          <div className="p-3">
            <div className="h-3 w-3/4 animate-pulse rounded bg-sunken" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading files</span>
    </div>
  );
}

/** An empty screen is an instruction, not an apology. */
function EmptyState({ query, filtered }: { query: string; filtered: boolean }) {
  if (query) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="text-sm font-semibold text-ink">No file is named like that</p>
        <p className="mx-auto mt-1.5 max-w-xs text-[13px] text-muted">
          Nothing matches <span className="font-medium text-ink">{query}</span>. Try part of the
          name instead of all of it.
        </p>
      </div>
    );
  }

  if (filtered) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="text-sm font-semibold text-ink">Nothing here yet</p>
        <p className="mt-1.5 text-[13px] text-muted">No file has that sharing setting.</p>
      </div>
    );
  }

  return (
    <div className="px-6 py-16 text-center">
      <UploadIcon className="mx-auto size-8 text-faint" />
      <p className="mt-3 text-sm font-semibold text-ink">Your files will show up here</p>
      <p className="mx-auto mt-1.5 max-w-xs text-[13px] text-muted">
        Drag files anywhere onto this area, or use the upload button.
      </p>
    </div>
  );
}
