'use client';

import { useCallback } from 'react';
import type { ShareResource, ShareRole } from '@sfs/contracts';
import { apiRequest } from './api-client';

/**
 * Creating and changing links, from the owner's side.
 *
 * Sharing lives under the thing being shared — `POST /files/:id/shares`,
 * `POST /folders/:id/shares` — and changing or revoking a link addresses the
 * link itself. Asking to share something that already has a live link changes
 * that link rather than minting a second one, so these calls are safe to repeat.
 */
export function useShares() {
  const shareFile = useCallback(
    (fileId: string, role: ShareRole) =>
      apiRequest<ShareResource>(`/api/v1/files/${fileId}/shares`, {
        method: 'POST',
        body: { role },
      }),
    [],
  );

  const shareFolder = useCallback(
    (folderId: string, role: ShareRole) =>
      apiRequest<ShareResource>(`/api/v1/folders/${folderId}/shares`, {
        method: 'POST',
        body: { role },
      }),
    [],
  );

  const setRole = useCallback(
    (shareId: string, role: ShareRole) =>
      apiRequest<ShareResource>(`/api/v1/users/me/shares/${shareId}`, {
        method: 'PATCH',
        body: { role },
      }),
    [],
  );

  const revoke = useCallback(
    (shareId: string) =>
      apiRequest<void>(`/api/v1/users/me/shares/${shareId}`, { method: 'DELETE' }),
    [],
  );

  return { shareFile, shareFolder, setRole, revoke };
}
