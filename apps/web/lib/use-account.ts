'use client';

import { useCallback } from 'react';
import type {
  ChangePasswordRequest,
  PublicUser,
  UpdateProfileRequest,
} from '@sfs/contracts';
import { apiRequest } from './api-client';
import { useAuth } from './auth-context';

/**
 * Changing your own account.
 *
 * Each call returns the updated profile, which is handed straight to the auth
 * context. The alternative — mutate, then refetch — shows a stale name for a
 * round trip and makes the interface feel like it is catching up with the
 * person using it.
 */
export function useAccount() {
  const { replaceUser } = useAuth();

  const updateProfile = useCallback(
    async (patch: UpdateProfileRequest) => {
      replaceUser(
        await apiRequest<PublicUser>('/api/v1/users/me', { method: 'PATCH', body: patch }),
      );
    },
    [replaceUser],
  );

  /**
   * Sends the image bytes as the request body.
   *
   * Not `FormData`: there is one part, and multipart exists to carry several.
   * The browser sets no boundary, the API runs no parser, and the file's own
   * MIME type is the request's `Content-Type` — which the server then ignores
   * in favour of reading the bytes.
   */
  const uploadAvatar = useCallback(
    async (file: File) => {
      replaceUser(
        await apiRequest<PublicUser>('/api/v1/users/me/avatar', { method: 'PUT', body: file }),
      );
    },
    [replaceUser],
  );

  const removeAvatar = useCallback(async () => {
    replaceUser(await apiRequest<PublicUser>('/api/v1/users/me/avatar', { method: 'DELETE' }));
  }, [replaceUser]);

  const changePassword = useCallback(
    (input: ChangePasswordRequest) =>
      apiRequest<void>('/api/v1/users/me/password', { method: 'POST', body: input }),
    [],
  );

  return { updateProfile, uploadAvatar, removeAvatar, changePassword };
}
