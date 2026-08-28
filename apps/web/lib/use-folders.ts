'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  FOLDER_ROOT,
  type FolderContents,
  type FolderRef,
  type FolderResource,
  type UpdateFolderRequest,
} from '@sfs/contracts';
import { ApiError, apiRequest } from './api-client';

/**
 * Where in the tree the dashboard is standing, and what is there.
 *
 * Kept separate from the file list because the two are paginated differently:
 * a folder's children arrive whole, a folder's files arrive a page at a time.
 */
export function useFolders(enabled: boolean) {
  const [folderId, setFolderId] = useState<FolderRef>(FOLDER_ROOT);
  const [contents, setContents] = useState<FolderContents | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (ref: FolderRef) => {
    setLoading(true);
    setError(null);
    try {
      setContents(await apiRequest<FolderContents>(`/api/v1/folders?parentId=${ref}`));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not open that folder.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load(folderId);
  }, [enabled, folderId, load]);

  const reload = useCallback(() => void load(folderId), [load, folderId]);

  /**
   * Creates a folder, by default in the one being looked at.
   *
   * The parent is a parameter because uploading a folder rebuilds a whole tree
   * before any file moves — each level is created inside the last, none of them
   * where the person happens to be standing.
   */
  const create = useCallback(
    async (name: string, parentId: FolderRef = folderId): Promise<FolderResource> => {
      const folder = await apiRequest<FolderResource>('/api/v1/folders', {
        method: 'POST',
        body: { name, parentId },
      });
      // Only the folder on screen needs redrawing; a nested one is not visible.
      if (parentId === folderId) reload();
      return folder;
    },
    [folderId, reload],
  );

  const update = useCallback(
    async (folder: FolderResource, patch: UpdateFolderRequest) => {
      await apiRequest<FolderResource>(`/api/v1/folders/${folder.id}`, {
        method: 'PATCH',
        body: patch,
      });
      reload();
    },
    [reload],
  );

  const remove = useCallback(
    async (folder: FolderResource) => {
      await apiRequest<void>(`/api/v1/folders/${folder.id}`, { method: 'DELETE' });
      reload();
    },
    [reload],
  );

  return {
    folderId,
    /** Steps into a folder, or back to the top. */
    open: setFolderId,
    contents,
    loading,
    error,
    reload,
    create,
    update,
    remove,
  };
}
