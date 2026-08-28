'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FileResource } from '@sfs/contracts';
import { ApiError, apiRequest } from './api-client';

/**
 * What has been deleted, and the two things that can be done about it.
 *
 * Loaded only when the trash is being looked at. It is a recovery screen, not
 * part of the normal browsing path, and fetching it alongside every file
 * listing would be a request nobody asked for.
 */
export function useTrash(enabled: boolean) {
  const [items, setItems] = useState<FileResource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await apiRequest<{ items: FileResource[] }>('/api/v1/files/trash');
      setItems(page.items);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not open the trash.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  const restore = useCallback(
    async (file: FileResource) => {
      await apiRequest<FileResource>(`/api/v1/files/${file.id}/restore`, { method: 'POST' });
      // Removed here rather than by refetching: the row is gone from this list
      // the moment the request succeeds, and waiting a round trip to say so
      // makes the button feel unsure of itself.
      setItems((current) => current.filter((entry) => entry.id !== file.id));
    },
    [],
  );

  const purge = useCallback(async (file: FileResource) => {
    await apiRequest<void>(`/api/v1/files/${file.id}/purge`, { method: 'DELETE' });
    setItems((current) => current.filter((entry) => entry.id !== file.id));
  }, []);

  return { items, loading, error, reload: load, restore, purge };
}
