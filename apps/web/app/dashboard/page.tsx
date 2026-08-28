'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ALLOWED_MIME_TYPES } from '@sfs/contracts';
import type {
  FileResource,
  FileSortField,
  FileVisibility,
  FolderRef,
  FolderResource,
} from '@sfs/contracts';
import { useAuth } from '@/lib/auth-context';
import { useFiles } from '@/lib/use-files';
import { useFolders } from '@/lib/use-folders';
import { useDebounced } from '@/lib/use-debounced';
import { Breadcrumb } from '@/components/breadcrumb';
import { ConfirmDialog, FolderNameDialog } from '@/components/folder-dialogs';
import { FileShareDialog, RenameFileDialog } from '@/components/file-dialogs';
import { FileViewer } from '@/components/file-viewer';
import { UploadTray } from '@/components/upload-tray';
import { ContextMenu, type ContextMenuPosition } from '@/components/context-menu';
import { SelectionBar } from '@/components/selection-bar';
import { MenuItem } from '@/components/ui/menu';
import { FileActions, FolderActions } from '@/components/item-menu';
import { NewFolderIcon, UploadIcon as UploadGlyph } from '@/components/icons';
import { modifiersOf, useSelection, type Selectable } from '@/lib/use-selection';
import { apiRequest } from '@/lib/api-client';
import { FolderShareDialog } from '@/components/folder-share-dialog';
import { UploadManager, type RejectedFile, type UploadTask } from '@/lib/upload-manager';
import { DropTarget } from '@/components/upload-controls';
import { Sidebar, type RailView } from '@/components/sidebar';
import { TrashView } from '@/components/trash-view';
import { AccountMenu } from '@/components/account-menu';
import { NewMenu } from '@/components/new-menu';
import { ProfileDialog } from '@/components/profile-dialog';
import { SettingsDialog } from '@/components/settings-dialog';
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

/** The rail's filters, for screens with no rail. */
/*
  The rail's destinations, for screens that have no rail. Trash belongs here:
  the sidebar is the only other way to reach it, and it is hidden below `lg`,
  so a deleted file was unrecoverable from a phone — the one place where a
  file is most likely to be deleted by accident.
*/
const MOBILE_FILTERS = [
  { value: 'ALL', label: 'My files' },
  { value: 'PRIVATE', label: 'Private' },
  { value: 'PUBLIC', label: 'Shared' },
  { value: 'TRASH', label: 'Trash' },
] as const;

/** How long typing pauses before the list goes and asks the server. */
const SEARCH_DEBOUNCE_MS = 300;

export default function DashboardPage() {
  const router = useRouter();
  const { status, user, storage, refreshUsage } = useAuth();

  const folders = useFolders(status === 'authenticated');
  const files = useFiles(status === 'authenticated');
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  /**
   * What is selected, and what was right-clicked.
   *
   * The details panel follows the selection when exactly one file is in it —
   * a panel describing "one of nine" would have to pick one arbitrarily.
   */
  const [menu, setMenu] = useState<{
    position: ContextMenuPosition;
    target: { kind: 'file'; file: FileResource } | { kind: 'folder'; folder: FolderResource } | null;
  } | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const backgroundUploadInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<ViewMode>('grid');
  /** Tracks whether the layout has been set from the account's preference. */
  const viewAdopted = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);

  /*
    The search box is uncontrolled by the query: it updates on every keystroke,
    and the query follows it a beat later. Binding the input straight to the
    query would mean either a request per character or a field that lags behind
    the person typing into it.
  */
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, SEARCH_DEBOUNCE_MS, search === '');

  /*
    Naming and deleting a folder both ask a question before they act, and both
    ask it in a real dialog rather than through `window.prompt` / `confirm`.
    Holding the subject in state is what lets the dialog word itself — "Delete
    Invoices and the 12 things in it" reads as a consequence; "OK / Cancel" does
    not.
  */
  const [namingFolder, setNamingFolder] = useState<{ folder?: FolderResource } | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderResource | null>(null);
  const [sharingFolder, setSharingFolder] = useState<FolderResource | null>(null);

  /** Which account dialog is open, if any. Both are opened from two places. */
  const [accountDialog, setAccountDialog] = useState<'profile' | 'settings' | null>(null);

  /** The file open in the viewer, by index into the current listing. */
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [renamingFile, setRenamingFile] = useState<FileResource | null>(null);
  const [deletingFile, setDeletingFile] = useState<FileResource | null>(null);
  /** The file whose link is being managed, shown in its own dialog. */
  const [sharingFile, setSharingFile] = useState<FileResource | null>(null);

  /**
   * Which rail entry is selected.
   *
   * Three of them are filters over the same listing; the trash is a different
   * screen entirely. Holding one value rather than a filter plus a boolean is
   * what stops the two ever disagreeing about what is on screen.
   */
  const [railView, setRailView] = useState<RailView>('ALL');

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  /*
    The account's preferred layout, applied once the profile has loaded and
    never again — otherwise switching the view here would be undone the next
    time the profile is refreshed for an unrelated reason.
  */
  useEffect(() => {
    if (viewAdopted.current || !user) return;
    viewAdopted.current = true;
    setView(user.preferences.defaultView);
  }, [user]);

  // The file list follows the breadcrumb. Search deliberately does not: the API
  // drops the folder scope when a query is present, so a search looks
  // everywhere and the notice below says so.
  useEffect(() => {
    files.setQuery((current) =>
      current.folderId === folders.folderId ? current : { ...current, folderId: folders.folderId },
    );
  }, [folders.folderId, files]);

  useEffect(() => {
    files.setQuery((current) =>
      current.search === debouncedSearch ? current : { ...current, search: debouncedSearch },
    );
  }, [debouncedSearch, files]);

  /**
   * One manager for the life of the screen. It holds in-flight XHRs, so
   * rebuilding it on a render would orphan uploads that are already running.
   */
  /**
   * The upload manager is built once and keeps the callbacks it was given, so
   * it cannot close over a `folders` that is replaced on every render.
   */
  const foldersRef = useRef(folders);
  foldersRef.current = folders;

  const managerRef = useRef<UploadManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new UploadManager({
      onChange: setUploads,
      onCompleted: (file) => {
        files.prepend(file);
        void refreshUsage();
        // A new file may have landed in a folder whose count is now stale.
        foldersRef.current?.reload();
      },
    });
  }
  const manager = managerRef.current;

  /** What a new file starts as, which the account decides in Settings. */
  const defaultVisibility: FileVisibility = user?.preferences.defaultVisibility ?? 'PRIVATE';

  const handleFiles = useCallback(
    (selected: File[], visibility: FileVisibility) => {
      setActionError(null);
      // Uploads land where you are standing, which is what dropping a file into
      // an open folder plainly means.
      manager.enqueue(selected, visibility, folders.folderId);
    },
    [manager, folders.folderId],
  );

  /**
   * Uploads a picked folder, rebuilding its shape first.
   *
   * Each file carries the path it came from. The directories along that path
   * are created once, in order, and cached — a folder of two hundred files
   * would otherwise ask the API to create the same folder two hundred times.
   * Only then does anything upload, so a file never lands somewhere temporary.
   */
  const uploadFolder = useCallback(
    async (selected: File[]) => {
      setActionError(null);

      const created = new Map<string, FolderRef>([['', folders.folderId]]);

      const ensureFolder = async (path: string): Promise<FolderRef> => {
        const existing = created.get(path);
        if (existing) return existing;

        const segments = path.split('/');
        const name = segments.pop() ?? path;
        const parent = await ensureFolder(segments.join('/'));

        const folder = await folders.create(name, parent);
        created.set(path, folder.id);
        return folder.id;
      };

      try {
        // Grouped by directory so each one is created once and its files are
        // enqueued together.
        const byDirectory = new Map<string, File[]>();
        for (const file of selected) {
          const relativePath = relativePathOf(file);
          const directory = relativePath.split('/').slice(0, -1).join('/');
          byDirectory.set(directory, [...(byDirectory.get(directory) ?? []), file]);
        }

        for (const [directory, batch] of byDirectory) {
          const target = await ensureFolder(directory);
          manager.enqueue(batch, defaultVisibility, target);
        }

        folders.reload();
      } catch {
        setActionError('Could not recreate that folder here.');
      }
    },
    [folders, manager, defaultVisibility],
  );

  const moveFile = useCallback(
    async (fileId: string, folderId: FolderRef) => {
      const file = files.files.find((candidate) => candidate.id === fileId);
      if (!file) return;

      setActionError(null);
      try {
        await files.update(file, { folderId });
        // It has left this view, so the listing and the folder counts both move.
        files.reload();
        folders.reload();
      } catch {
        setActionError('Could not move that file.');
      }
    },
    [files, folders],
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

  const submitFolderName = useCallback(
    async (name: string) => {
      const folder = namingFolder?.folder;
      // Errors are raised, not swallowed: the dialog renders them beside the
      // field that caused them.
      if (folder) await folders.update(folder, { name });
      else await folders.create(name);
    },
    [folders, namingFolder],
  );

  const confirmFolderDelete = useCallback(async () => {
    if (!deletingFolder) return;
    await folders.remove(deletingFolder);
    // Files inside it went with it, so both the listing and the quota move.
    files.reload();
    void refreshUsage();
  }, [deletingFolder, folders, files, refreshUsage]);

  /*
    The order the grid draws in — folders first, then files — so a Shift-click
    range covers what a person actually sees rather than the order the API
    returned.
  */
  const visibleItems = useMemo<Selectable[]>(
    () => [
      ...(folders.contents?.folders ?? []).map((folder) => ({
        kind: 'folder' as const,
        id: folder.id,
      })),
      ...files.files.map((file) => ({ kind: 'file' as const, id: file.id })),
    ],
    [folders.contents?.folders, files.files],
  );

  const selection = useSelection(visibleItems);

  const selectedFileIds = useMemo(
    () => selection.selected.filter((item) => item.kind === 'file').map((item) => item.id),
    [selection.selected],
  );
  const selectedFolderIds = useMemo(
    () => selection.selected.filter((item) => item.kind === 'folder').map((item) => item.id),
    [selection.selected],
  );

  /*
    The keys a file manager is expected to answer.

    Ignored while a field has focus, or Backspace in the search box would move
    files to the trash. Also ignored while the viewer or a dialog is open —
    those have their own Escape, and two handlers racing for one key press is
    how a dialog closes and deletes something on the same stroke.
  */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (typing || viewerIndex !== null || namingFolder || deletingFolder || deletingFile) return;

      if (event.key === 'Escape') selection.clear();

      if ((event.key === 'Delete' || event.key === 'Backspace') && selection.count > 0) {
        event.preventDefault();
        setBulkDeleting(true);
      }

      if (event.key === 'a' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        selection.selectAll();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selection, viewerIndex, namingFolder, deletingFolder, deletingFile]);

  const openContextMenu = useCallback(
    (
      target:
        | { kind: 'file'; file: FileResource }
        | { kind: 'folder'; folder: FolderResource },
      event: React.MouseEvent,
    ) => {
      event.preventDefault();

      /*
        Right-clicking something outside the selection selects it first, which
        is what every file manager does — otherwise "Move to trash" would act on
        whatever happened to be selected a moment ago, not on the thing under
        the pointer.
      */
      const item: Selectable =
        target.kind === 'file'
          ? { kind: 'file', id: target.file.id }
          : { kind: 'folder', id: target.folder.id };

      if (!selection.isSelected(item)) selection.select(item);
      setMenu({ position: { x: event.clientX, y: event.clientY }, target });
    },
    [selection],
  );

  /** Right-clicking the empty area offers what can be created there. */
  const openBackgroundMenu = useCallback((event: React.MouseEvent) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    setMenu({ position: { x: event.clientX, y: event.clientY }, target: null });
  }, []);

  const openViewer = useCallback(
    (file: FileResource) => {
      const index = files.files.findIndex((candidate) => candidate.id === file.id);
      if (index >= 0) setViewerIndex(index);
    },
    [files.files],
  );

  /**
   * Downloads without leaving the page.
   *
   * The API answers with a signed URL rather than the bytes, and the browser
   * does the transfer — so a 500 MB file does not depend on this tab staying
   * open, and the access token never travels in a URL.
   */
  const downloadFile = useCallback(async (file: FileResource) => {
    try {
      const payload = await apiRequest<{ url: string }>(`/api/v1/files/${file.id}/download-url`);
      window.location.href = payload.url;
    } catch {
      setActionError('Could not start that download.');
    }
  }, []);

  /** The details panel shows one file, so it appears only for a selection of one. */
  /**
   * Deletes everything selected, then reports what could not be deleted rather
   * than failing the whole batch. Nine successes and one failure is not a
   * failure, and telling someone their delete did not work when eight of them
   * did would be worse than saying nothing.
   */
  const deleteSelection = useCallback(async () => {
    const files_ = selectedFileIds
      .map((id) => files.files.find((file) => file.id === id))
      .filter((file): file is FileResource => Boolean(file));
    const folders_ = selectedFolderIds
      .map((id) => folders.contents?.folders.find((folder) => folder.id === id))
      .filter((folder): folder is FolderResource => Boolean(folder));

    const results = await Promise.allSettled([
      ...files_.map((file) => files.remove(file)),
      ...folders_.map((folder) => folders.remove(folder)),
    ]);

    const failed = results.filter((result) => result.status === 'rejected').length;
    setActionError(
      failed > 0 ? `${failed} of ${results.length} could not be moved to the trash.` : null,
    );

    selection.clear();
    files.reload();
    folders.reload();
    void refreshUsage();
  }, [selectedFileIds, selectedFolderIds, files, folders, selection, refreshUsage]);

  const downloadSelection = useCallback(() => {
    // One at a time, in order. A browser refuses a burst of navigations, and a
    // zip would mean building archives on the server for a convenience.
    for (const id of selectedFileIds) {
      const file = files.files.find((candidate) => candidate.id === id);
      if (file) void downloadFile(file);
    }
  }, [selectedFileIds, files.files, downloadFile]);

  const selectedFile = useMemo(
    () =>
      selectedFileIds.length === 1 && selectedFolderIds.length === 0
        ? (files.files.find((file) => file.id === selectedFileIds[0]) ?? null)
        : null,
    [files.files, selectedFileIds, selectedFolderIds],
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

  /** Everything the New button can start, gathered once for both placements. */
  const newMenu = {
    onNewFolder: () => setNamingFolder({}),
    onFiles: handleFiles,
    onFolderUpload: (selected: File[]) => void uploadFolder(selected),
    onRejected: setRejected,
    defaultVisibility,
  };

  // True while the field holds something the list has not asked about yet.
  const searching = search !== files.query.search || (files.loading && search.length > 0);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 sm:gap-6 sm:px-6">
          <Wordmark />

          {/*
            Search sits in the top bar rather than above the list, because it
            searches the whole account and not the folder on screen. Where a
            control lives is a claim about what it acts on.
          */}
          <div className="relative min-w-0 flex-1 sm:max-w-2xl">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <label htmlFor="file-search" className="sr-only">
              Search your files by name
            </label>
            <input
              id="file-search"
              type="search"
              placeholder="Search in Cloudisk"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-11 w-full rounded-full border border-transparent bg-sunken pl-10 pr-4 text-sm text-ink transition-colors placeholder:text-faint focus:border-line-strong focus:bg-surface"
            />
            {/* Says the list is catching up, without moving anything. */}
            {searching ? (
              <Spinner className="absolute right-4 top-1/2 size-4 -translate-y-1/2 text-faint" />
            ) : null}
          </div>

          {/*
            Pushed to the far edge rather than left to sit wherever the search
            field happens to end. The account belongs in the corner: it is the
            one control whose position people rely on without looking.
          */}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <AccountMenu
              onOpenProfile={() => setAccountDialog('profile')}
              onOpenSettings={() => setAccountDialog('settings')}
            />
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1600px] gap-6 px-4 py-5 sm:px-6 lg:py-7">
        <Sidebar
          filter={railView === 'TRASH' ? 'TRASH' : files.query.visibility}
          onFilter={(value) => {
            setRailView(value);
            selection.clear();
            if (value !== 'TRASH') {
              files.setQuery((current) => ({ ...current, visibility: value }));
            }
          }}
          onOpenSettings={() => setAccountDialog('settings')}
          storage={storage}
          newMenu={newMenu}
        />

        <main className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Narrow screens get the rail's contents inline. */}
          <div className="flex items-center gap-2 lg:hidden">
            <NewMenu {...newMenu} className="shrink-0" />
            <div className="flex flex-1 gap-1 overflow-x-auto">
              {MOBILE_FILTERS.map((filter) => (
                <FilterChip
                  key={filter.value}
                  label={filter.label}
                  active={
                    railView === 'TRASH'
                      ? filter.value === 'TRASH'
                      : filter.value === files.query.visibility
                  }
                  onClick={() => {
                    // The same transition the rail makes, so the two controls
                    // cannot disagree about which view is open.
                    setRailView(filter.value);
                    selection.clear();
                    if (filter.value !== 'TRASH') {
                      files.setQuery((current) => ({ ...current, visibility: filter.value }));
                    }
                  }}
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

          {files.query.search && folders.contents?.folder ? (
            <p className="text-[13px] text-muted">
              Searching every folder, not just{' '}
              <span className="font-medium text-ink">{folders.contents.folder.name}</span>.
            </p>
          ) : null}

          {railView === 'TRASH' ? (
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              <div className="border-b border-line px-4 py-2.5">
                <h1 className="text-[13px] font-semibold text-ink">Trash</h1>
                <p className="text-[12px] text-muted">
                  Files stay here for 30 days, then are removed for good.
                </p>
              </div>

              <TrashView
                onRestored={() => {
                  files.reload();
                  void refreshUsage();
                }}
              />
            </section>
          ) : (
            /*
              Clicking the empty area clears the selection and right-clicking it
              offers what can be made there — the two things a file manager's
              background is for.
            */
            <DropTarget
            {...intake}
            className="min-h-0 flex-1"
            onBackgroundClick={selection.clear}
            onBackgroundContextMenu={openBackgroundMenu}
          >
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              {selection.count > 0 ? (
                <SelectionBar
                  fileCount={selectedFileIds.length}
                  folderCount={selectedFolderIds.length}
                  canShare={selection.count === 1}
                  onDownload={downloadSelection}
                  onShare={() => {
                    if (selectedFile) setSharingFile(selectedFile);
                    else {
                      const folder = folders.contents?.folders.find(
                        (entry) => entry.id === selectedFolderIds[0],
                      );
                      if (folder) setSharingFolder(folder);
                    }
                  }}
                  onDelete={() => setBulkDeleting(true)}
                  onClear={selection.clear}
                />
              ) : null}

              <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 sm:px-4">
                {/*
                  A crumb is also somewhere a file can be dropped, which is how
                  you move something back out of a folder without navigating
                  there first.
                */}
                <div className="min-w-0 flex-1">
                  <Breadcrumb
                    contents={folders.contents}
                    onOpen={(ref) => {
                      folders.open(ref);
                      selection.clear();
                    }}
                    onMoveFile={(fileId, folderId) => void moveFile(fileId, folderId)}
                  />
                </div>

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
              ) : files.files.length === 0 &&
                activeUploads.length === 0 &&
                (folders.contents?.folders.length ?? 0) === 0 ? (
                <EmptyState
                  query={files.query.search}
                  filtered={files.query.visibility !== 'ALL'}
                />
              ) : view === 'grid' ? (
                <FileGrid
                  folders={folders.contents?.folders ?? []}
                  files={files.files}
                  uploads={activeUploads}
                  isSelected={selection.isSelected}
                  onSelect={(file, event) =>
                    selection.select({ kind: 'file', id: file.id }, modifiersOf(event))
                  }
                  onSelectFolder={(folder, event) =>
                    selection.select({ kind: 'folder', id: folder.id }, modifiersOf(event))
                  }
                  onContextMenu={openContextMenu}
                  onOpenFile={openViewer}
                  onDownloadFile={(file) => void downloadFile(file)}
                  onShareFile={setSharingFile}
                  onRenameFile={setRenamingFile}
                  onDeleteFile={setDeletingFile}
                  onOpenFolder={(id) => {
                    folders.open(id);
                    selection.clear();
                  }}
                  onRenameFolder={(folder) => setNamingFolder({ folder })}
                  onShareFolder={setSharingFolder}
                  onDeleteFolder={setDeletingFolder}
                  onMoveFile={(fileId, folderId) => void moveFile(fileId, folderId)}
                />
              ) : (
                <div className="overflow-x-auto overflow-y-hidden">
                  <FileList
                    folders={folders.contents?.folders ?? []}
                    files={files.files}
                    uploads={activeUploads}
                    isSelected={selection.isSelected}
                    sortBy={files.query.sortBy}
                    sortOrder={files.query.sortOrder}
                    onSort={handleSort}
                    onSelect={(file, event) =>
                      selection.select({ kind: 'file', id: file.id }, modifiersOf(event))
                    }
                    onSelectFolder={(folder, event) =>
                      selection.select({ kind: 'folder', id: folder.id }, modifiersOf(event))
                    }
                    onContextMenu={openContextMenu}
                    onOpenFile={openViewer}
                    onDownloadFile={(file) => void downloadFile(file)}
                    onShareFile={setSharingFile}
                    onRenameFile={setRenamingFile}
                    onDeleteFile={setDeletingFile}
                    onOpenFolder={(id) => {
                      folders.open(id);
                      selection.clear();
                    }}
                    onRenameFolder={(folder) => setNamingFolder({ folder })}
                    onShareFolder={setSharingFolder}
                    onDeleteFolder={setDeletingFolder}
                    onMoveFile={(fileId, folderId) => void moveFile(fileId, folderId)}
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
          )}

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
                  selection.clear();
                  void refreshUsage();
                }}
                // A link is created, changed or revoked through its own
                // endpoint, so the row it belongs to has to be re-read.
                onRefresh={async () => {
                  files.reload();
                  await Promise.resolve();
                }}
                onClose={selection.clear}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/*
        Uploads live in the corner rather than in the grid, because they outlive
        the folder they were started from: dropping twenty files and carrying on
        browsing must not lose the progress.
      */}
      {/*
        The background menu needs a file picker of its own: the ones inside the
        New menu only exist while that menu is open.
      */}
      <input
        ref={backgroundUploadInput}
        type="file"
        multiple
        accept={ALLOWED_MIME_TYPES.join(',')}
        className="sr-only"
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          if (chosen.length > 0) handleFiles(chosen, defaultVisibility);
          event.target.value = '';
        }}
      />

      <UploadTray tasks={uploads} manager={manager} />

      {menu ? (
        <ContextMenu position={menu.position} onClose={() => setMenu(null)}>
          {menu.target === null ? (
            <>
              <MenuItem icon={<NewFolderIcon className="size-4" />} onClick={() => setNamingFolder({})}>
                New folder
              </MenuItem>
              <MenuItem
                icon={<UploadGlyph className="size-4" />}
                onClick={() => backgroundUploadInput.current?.click()}
              >
                Upload files
              </MenuItem>
            </>
          ) : menu.target.kind === 'file' ? (
            <FileActions
              file={menu.target.file}
              count={selection.count}
              onOpen={openViewer}
              onDownload={(file) => void downloadFile(file)}
              onShare={setSharingFile}
              onRename={setRenamingFile}
              onDelete={(file) => (selection.count > 1 ? setBulkDeleting(true) : setDeletingFile(file))}
            />
          ) : (
            <FolderActions
              folder={menu.target.folder}
              count={selection.count}
              onOpen={(folder) => {
                folders.open(folder.id);
                selection.clear();
              }}
              onShare={setSharingFolder}
              onRename={(folder) => setNamingFolder({ folder })}
              onDelete={(folder) =>
                selection.count > 1 ? setBulkDeleting(true) : setDeletingFolder(folder)
              }
            />
          )}
        </ContextMenu>
      ) : null}

      {bulkDeleting ? (
        <ConfirmDialog
          open
          title={`Move ${selection.count} ${selection.count === 1 ? 'item' : 'items'} to trash?`}
          description="Folders take everything inside them. Files can be put back for 30 days."
          confirmLabel="Move to trash"
          onConfirm={deleteSelection}
          onClose={() => setBulkDeleting(false)}
        />
      ) : null}

      {viewerIndex !== null && files.files[viewerIndex] ? (
        <FileViewer
          files={files.files}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          onDelete={(file) => {
            setViewerIndex(null);
            setDeletingFile(file);
          }}
          onChanged={files.reload}
        />
      ) : null}

      {sharingFile ? (
        <FileShareDialog
          // Re-read from the listing, so the panel follows a link that was just
          // created rather than the snapshot the click captured.
          file={files.files.find((entry) => entry.id === sharingFile.id) ?? sharingFile}
          onChanged={files.reload}
          onClose={() => setSharingFile(null)}
        />
      ) : null}

      {renamingFile ? (
        <RenameFileDialog
          file={renamingFile}
          onSubmit={async (filename) => {
            await files.update(renamingFile, { filename });
          }}
          onClose={() => setRenamingFile(null)}
        />
      ) : null}

      {deletingFile ? (
        <ConfirmDialog
          open
          title={`Move "${deletingFile.filename}" to trash?`}
          description="You can put it back from the trash for the next 30 days."
          confirmLabel="Move to trash"
          onConfirm={async () => {
            await files.remove(deletingFile);
            selection.clear();
            void refreshUsage();
          }}
          onClose={() => setDeletingFile(null)}
        />
      ) : null}

      <ProfileDialog
        open={accountDialog === 'profile'}
        onClose={() => setAccountDialog(null)}
      />
      <SettingsDialog
        open={accountDialog === 'settings'}
        onClose={() => setAccountDialog(null)}
      />

      {namingFolder ? (
        <FolderNameDialog
          open
          initialName={namingFolder.folder?.name}
          onSubmit={submitFolderName}
          onClose={() => setNamingFolder(null)}
        />
      ) : null}

      {sharingFolder ? (
        <FolderShareDialog
          folder={
            // Re-read from the listing so the panel follows a link that was
            // just created, rather than the snapshot the click captured.
            folders.contents?.folders.find((entry) => entry.id === sharingFolder.id) ??
            sharingFolder
          }
          onChanged={() => folders.reload()}
          onClose={() => setSharingFolder(null)}
        />
      ) : null}

      {deletingFolder ? (
        <ConfirmDialog
          open
          title={`Delete "${deletingFolder.name}"?`}
          description={
            deletingFolder.itemCount > 0
              ? 'Everything inside it goes too, and any share link inside it stops working.'
              : 'The folder is empty, so nothing else goes with it.'
          }
          confirmLabel="Delete folder"
          onConfirm={confirmFolderDelete}
          onClose={() => setDeletingFolder(null)}
        />
      ) : null}
    </div>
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

/**
 * Where a picked file sat inside the folder that was chosen.
 *
 * `webkitRelativePath` is populated only by a directory picker, and is not in
 * the DOM types because it is not in the standard. A file picked any other way
 * has no path, and is treated as sitting at the top.
 */
function relativePathOf(file: File): string {
  const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return path && path.length > 0 ? path : file.name;
}
