'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FileContentResponse, FileResource } from '@sfs/contracts';
import { ApiError, apiRequest } from './api-client';

/**
 * The text inside a file, for the viewer to show and the editor to save.
 *
 * Read through the API rather than from a storage URL: the bytes come back as
 * a JSON string and are put into an element as text, so a file whose contents
 * happen to be HTML is displayed rather than interpreted. That is the whole
 * reason text is not on the inline-preview list.
 */

export interface TextContentState {
  status: 'loading' | 'ready' | 'failed';
  content: string;
  truncated: boolean;
  error: string | null;
}

export function useFileContent(fileId: string | null, enabled: boolean) {
  const [state, setState] = useState<TextContentState>({
    status: 'loading',
    content: '',
    truncated: false,
    error: null,
  });

  useEffect(() => {
    if (!fileId || !enabled) return;

    let active = true;
    setState({ status: 'loading', content: '', truncated: false, error: null });

    void (async () => {
      try {
        const payload = await apiRequest<FileContentResponse>(`/api/v1/files/${fileId}/content`);
        if (!active) return;
        setState({
          status: 'ready',
          content: payload.content,
          truncated: payload.truncated,
          error: null,
        });
      } catch (caught) {
        if (!active) return;
        setState({
          status: 'failed',
          content: '',
          truncated: false,
          error: caught instanceof ApiError ? caught.message : 'Could not open this file.',
        });
      }
    })();

    return () => {
      active = false;
    };
  }, [fileId, enabled]);

  const save = useCallback(
    async (content: string): Promise<FileResource> => {
      const updated = await apiRequest<FileResource>(`/api/v1/files/${fileId}/content`, {
        method: 'PUT',
        body: { content },
      });
      setState((current) => ({ ...current, content }));
      return updated;
    },
    [fileId],
  );

  return { ...state, save };
}
