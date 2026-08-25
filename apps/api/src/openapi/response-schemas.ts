import { z } from 'zod';
import { ERROR_CODES, FILE_STATUS, FILE_VISIBILITY } from '@sfs/contracts';

/**
 * Zod descriptions of every response body.
 *
 * The request side of the contract already lives in `@sfs/contracts` as runtime
 * validators. Responses are described here in the same language so that the
 * published OpenAPI document is derived from schemas rather than transcribed by
 * hand — a hand-written spec drifts from the implementation the first time
 * either changes.
 */

export const apiErrorSchema = z
  .object({
    error: z.object({
      code: z.enum(Object.values(ERROR_CODES) as [string, ...string[]]),
      message: z.string(),
      details: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .optional()
        .describe('Field-level problems. Present on validation failures.'),
      requestId: z.string().describe('Matches the X-Request-Id response header.'),
    }),
  })
  .describe('Uniform error envelope returned by every non-2xx response.');

export const publicUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const authSessionSchema = z.object({
  user: publicUserSchema,
  accessToken: z.string().describe('Bearer token. Hold in memory; never persist.'),
  expiresIn: z.number().int().describe('Seconds until the access token expires.'),
});

export const currentUserSchema = z.object({
  user: publicUserSchema,
  storage: z.object({
    usedBytes: z.number().int(),
    quotaBytes: z.number().int(),
    fileCount: z.number().int(),
  }),
});

export const shareLinkSchema = z.object({
  token: z.string(),
  url: z.string().url(),
});

export const fileResourceSchema = z.object({
  id: z.string().uuid(),
  filename: z.string(),
  contentType: z.string().describe('Confirmed by inspecting the stored bytes.'),
  size: z.number().int().describe('Byte size reported by object storage.'),
  visibility: z.enum(FILE_VISIBILITY),
  status: z.enum(FILE_STATUS),
  checksumSha256: z.string().nullable(),
  share: shareLinkSchema.nullable().describe('Present only while the file is public.'),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const uploadTicketSchema = z.object({
  method: z.literal('POST'),
  url: z.string().url().describe('Object storage endpoint to POST the bytes to.'),
  fields: z
    .record(z.string())
    .describe('Multipart form fields that must be sent before the file part.'),
  fileFieldName: z.literal('file'),
  expiresAt: z.string().datetime(),
  maxSizeBytes: z.number().int().describe('Enforced by object storage, not by this API.'),
});

export const createUploadResponseSchema = z.object({
  file: fileResourceSchema,
  upload: uploadTicketSchema,
});

export const fileListSchema = z.object({
  items: z.array(fileResourceSchema),
  pageInfo: z.object({
    nextCursor: z.string().nullable(),
    hasNextPage: z.boolean(),
  }),
});

export const publicFileSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  createdAt: z.string().datetime(),
  ownerDisplayName: z.string().nullable(),
});
