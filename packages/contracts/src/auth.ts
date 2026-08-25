import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './constants.js';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(254) // RFC 5321 maximum path length
  .email('Must be a valid email address');

/**
 * Length is the property that actually resists offline cracking, so it carries
 * most of the weight here. The two composition rules exist to stop the very
 * weakest inputs without pushing users toward `Password1!` patterns.
 */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((v) => /[a-zA-Z]/.test(v), 'Password must contain at least one letter')
  .refine((v) => /[0-9]/.test(v), 'Password must contain at least one number');

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1).max(80).optional(),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  // Deliberately not `passwordSchema`: tightening rules later must not lock
  // existing users out of their own accounts.
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export interface PublicUser {
  id: string;
  email: string;
  displayName: string | null;
  createdAt: string;
}

export interface AuthSessionResponse {
  user: PublicUser;
  /** Short-lived bearer token. The refresh token travels in an httpOnly cookie. */
  accessToken: string;
  /** Seconds until `accessToken` expires. */
  expiresIn: number;
}

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
  fileCount: number;
}

export interface CurrentUserResponse {
  user: PublicUser;
  storage: StorageUsage;
}
