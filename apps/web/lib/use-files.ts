'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FOLDER_ROOT,
  type FileResource,
  type FileSortField,
  type FileVisibility,
  type FolderRef,
  type Page,
  type UpdateFileRequest,
} from '@sfs/contracts';
import { ApiError, apiRequest } from './api-client';

/**
 * The dashboard's file list: querying, paging, and the mutations a user can
 * perform on a row.
 *
 * Kept out of the components so the table can stay a rendering concern, and so
 * the optimistic-update rules live in one place instead of being repeated per
 * action.
 */

export interface FileQuery {
  /** Which folder to list. A search ignores this, by design. */
  folderId: FolderRef;
  search: string;
  visibility: FileVisibility | 'ALL';
  sortBy: FileSortField;
  sortOrder: 'asc' | 'desc';
}

export const DEFAULT_QUERY: FileQuery = {
  folderId: FOLDER_ROOT,
  search: '',
  visibility: 'ALL',
  sortBy: 'createdAt',
  sortOrder: 'desc',
};

const PAGE_SIZE = 20;

export function useFiles(enabled: boolean) {
  const [query, setQuery] = useState<FileQuery>(DEFAULT_QUERY);
  const [files, setFiles] = useState<FileResource[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Guards against an out-of-order response overwriting a newer one.
   *
   * Typing in the search box fires a request per keystroke-batch; without this,
   * a slow early response can land after a fast later one and put stale rows on
   * screen.
   */
  const requestSequence = useRef(0);

  const buildQueryString = useCallback((current: FileQuery, nextCursor?: string) => {
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      sortBy: current.sortBy,
      sortOrder: current.sortOrder,
      folderId: current.folderId,
    });
    if (current.search.trim()) params.set('q', current.search.trim());
    if (current.visibility !== 'ALL') params.set('visibility', current.visibility);
    if (nextCursor) params.set('cursor', nextCursor);
    return params.toString();
  }, []);

  const load = useCallback(
    async (current: FileQuery) => {
      const sequence = (requestSequence.current += 1);
      setLoading(true);
      setError(null);

      try {
        const page = await apiRequest<Page<FileResource>>(
          `/api/v1/files?${buildQueryString(current)}`,
        );
        if (sequence !== requestSequence.current) return;

        setFiles(page.items);
        setCursor(page.pageInfo.nextCursor);
      } catch (caught) {
        if (sequence !== requestSequence.current) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load your files.');
      } finally {
        if (sequence === requestSequence.current) setLoading(false);
      }
    },
    [buildQueryString],
  );

  useEffect(() => {
    if (!enabled) return;
    // The search term arrives here already debounced, by the screen that owns
    // the input. Pacing it twice would make the list feel behind the typing.
    void load(query);
  }, [enabled, query, load]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);

    try {
      const page = await apiRequest<Page<FileResource>>(
        `/api/v1/files?${buildQueryString(query, cursor)}`,
      );
      setFiles((previous) => [...previous, ...page.items]);
      setCursor(page.pageInfo.nextCursor);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load more files.');
    } finally {
      setLoadingMore(false);
    }
  }, [buildQueryString, cursor, loadingMore, query]);

  /** Puts a newly uploaded file at the top without refetching the page. */
  const prepend = useCallback((file: FileResource) => {
    setFiles((previous) => [file, ...previous.filter((existing) => existing.id !== file.id)]);
  }, []);

  /**
   * Applies a change immediately and rolls back if the API refuses it.
   *
   * Toggling visibility is the most-used control on this screen, and waiting a
   * round trip to see the switch move makes the whole interface feel unsure of
   * itself. Rolling back on failure is what makes that honest.
   */
  const update = useCallback(
    async (file: FileResource, patch: UpdateFileRequest): Promise<FileResource> => {
      const optimistic: FileResource = {
        ...file,
        ...(patch.filename ? { filename: patch.filename } : {}),
        ...(patch.visibility ? { visibility: patch.visibility } : {}),
        // The share token is server-generated, so an optimistic public state
        // shows the row as public with its link still pending.
        ...(patch.visibility === 'PRIVATE' ? { share: null } : {}),
      };
      setFiles((previous) => previous.map((row) => (row.id === file.id ? optimistic : row)));

      try {
        const updated = await apiRequest<FileResource>(`/api/v1/files/${file.id}`, {
          method: 'PATCH',
          body: patch,
        });
        setFiles((previous) => previous.map((row) => (row.id === file.id ? updated : row)));
        return updated;
      } catch (caught) {
        setFiles((previous) => previous.map((row) => (row.id === file.id ? file : row)));
        throw caught;
      }
    },
    [],
  );

  const remove = useCallback(async (file: FileResource): Promise<void> => {
    let removedIndex = -1;

    setFiles((previous) => {
      removedIndex = previous.findIndex((row) => row.id === file.id);
      return previous.filter((row) => row.id !== file.id);
    });

    try {
      await apiRequest<void>(`/api/v1/files/${file.id}`, { method: 'DELETE' });
    } catch (caught) {
      // Restored at its original position. Reappearing at the bottom of the
      // list would read as a second, different file rather than as an undo.
      setFiles((previous) => {
        if (removedIndex < 0) return [file, ...previous];
        const restored = [...previous];
        restored.splice(removedIndex, 0, file);
        return restored;
      });
      throw caught;
    }
  }, []);

  return {
    query,
    setQuery,
    files,
    loading,
    loadingMore,
    error,
    hasMore: cursor !== null,
    loadMore,
    prepend,
    update,
    remove,
    reload: () => void load(query),
  };
}
