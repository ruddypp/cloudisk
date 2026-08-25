import { z } from 'zod';

/**
 * Share tokens are 256 bits of randomness rendered as 43 base64url characters.
 * They are the only credential protecting a public file, so they are validated
 * as strictly as any other secret before touching the database.
 */
export const SHARE_TOKEN_LENGTH = 43;

export const shareTokenSchema = z
  .string()
  .length(SHARE_TOKEN_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/, 'Malformed share token');

export const shareTokenParamsSchema = z.object({
  token: shareTokenSchema,
});
export type ShareTokenParams = z.infer<typeof shareTokenParamsSchema>;
