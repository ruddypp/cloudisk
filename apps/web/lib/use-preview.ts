'use client';

import { useEffect, useState } from 'react';
import { previewKindOf, type PreviewUrlResponse } from '@sfs/contracts';
import { apiRequest } from './api-client';

/**
 * Fetches the short-lived URL that renders a file as a thumbnail.
 *
 * Preview URLs are signed and expire in a minute, so they cannot be embedded in
 * the file list itself — a grid left open would quietly fill with broken
 * images. They are fetched per tile instead, cached for as long as they are
 * valid, and re-fetched when they are not.
 */

interface CachedPreview {
  url: string;
  expiresAt: number;
}

/**
 * Module-level, so scrolling a grid back and forth does not re-request URLs
 * that are still good, and so two views of the same file share one request.
 */
const cache = new Map<string, CachedPreview>();
const inFlight = new Map<string, Promise<string | null>>();

/** Discarded a little early, so a URL cannot expire mid-request. */
const EXPIRY_MARGIN_MS = 5_000;

function cached(fileId: string): string | null {
  const entry = cache.get(fileId);
  if (!entry) return null;
  if (entry.expiresAt - EXPIRY_MARGIN_MS <= Date.now()) {
    cache.delete(fileId);
    return null;
  }
  return entry.url;
}

async function fetchPreviewUrl(fileId: string): Promise<string | null> {
  const existing = inFlight.get(fileId);
  if (existing) return existing;

  const request = (async () => {
    try {
      const preview = await apiRequest<PreviewUrlResponse>(`/api/v1/files/${fileId}/preview-url`);
      cache.set(fileId, { url: preview.url, expiresAt: new Date(preview.expiresAt).getTime() });
      return preview.url;
    } catch {
      // A file the server will not preview is not an error worth showing; the
      // caller draws a glyph instead.
      return null;
    } finally {
      inFlight.delete(fileId);
    }
  })();

  inFlight.set(fileId, request);
  return request;
}

export type PreviewState =
  | { status: 'unsupported' }
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'unavailable' };

/**
 * Kinds the storage service serves inline, and which therefore have a URL.
 *
 * Text is not one of them: it is read through the API and put into an element
 * as text, never handed to the browser as a document.
 */
function hasInlineUrl(contentType: string): boolean {
  const kind = previewKindOf(contentType);
  return kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf';
}

export function usePreview(fileId: string, contentType: string): PreviewState {
  const previewable = hasInlineUrl(contentType);
  const [state, setState] = useState<PreviewState>(() => {
    if (!previewable) return { status: 'unsupported' };
    const hit = cached(fileId);
    return hit ? { status: 'ready', url: hit } : { status: 'loading' };
  });

  useEffect(() => {
    if (!previewable) {
      setState({ status: 'unsupported' });
      return;
    }

    const hit = cached(fileId);
    if (hit) {
      setState({ status: 'ready', url: hit });
      return;
    }

    let active = true;
    setState({ status: 'loading' });

    void fetchPreviewUrl(fileId).then((url) => {
      if (!active) return;
      setState(url ? { status: 'ready', url } : { status: 'unavailable' });
    });

    return () => {
      active = false;
    };
  }, [fileId, previewable]);

  return state;
}

/** Drops a file's cached URL, so a replaced or deleted file is not shown stale. */
export function forgetPreview(fileId: string): void {
  cache.delete(fileId);
}
