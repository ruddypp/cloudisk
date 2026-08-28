import { z } from 'zod';
import { displayNameSchema, passwordSchema } from './auth';
import { AVATAR_MIME_TYPES, MAX_AVATAR_BYTES } from './constants';

/**
 * What a signed-in person may change about their own account.
 *
 * Everything here addresses `/users/me` rather than `/users/:id`. There is no
 * way to name another account in this API at all, which is a stronger statement
 * than checking that the id matches the caller.
 */

export const userPreferencesSchema = z.object({
  /** What the visibility toggle starts at for a newly uploaded file. */
  defaultVisibility: z.enum(['PRIVATE', 'PUBLIC']),
  defaultView: z.enum(['grid', 'list']),
});
export type UserPreferencesInput = z.infer<typeof userPreferencesSchema>;

export const updateProfileRequestSchema = z
  .object({
    // Nullable, because clearing a display name is a thing someone may want;
    // `undefined` means "leave it alone" and `null` means "remove it".
    displayName: displayNameSchema.nullable().optional(),
    preferences: userPreferencesSchema.partial().optional(),
  })
  .refine(
    (value) => value.displayName !== undefined || value.preferences !== undefined,
    'Nothing to update',
  );
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const changePasswordRequestSchema = z
  .object({
    // Not `passwordSchema`: the password already on the account was accepted
    // under whatever rules applied the day it was set.
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: passwordSchema,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'The new password must be different',
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** Content types an avatar may be. Narrower than the file allowlist. */
export const avatarContentTypeSchema = z.enum(AVATAR_MIME_TYPES);

export const AVATAR_MAX_BYTES = MAX_AVATAR_BYTES;

/** One active refresh-token family, shown so a person can end it. */
export interface SessionSummary {
  id: string;
  /** True for the session making the request. */
  current: boolean;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
}
