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

/**
 * Reporting a shared file.
 *
 * The OWASP File Upload Cheat Sheet asks that a service hosting user content
 * let people report illegal material and let copyright owners report abuse.
 * The reasons are a fixed list rather than free text so reports can be triaged
 * without reading every one, with `details` for the specifics.
 */
export const ABUSE_REASONS = [
  'COPYRIGHT',
  'ILLEGAL',
  'MALWARE',
  'PERSONAL_DATA',
  'OTHER',
] as const;

export type AbuseReason = (typeof ABUSE_REASONS)[number];

export const ABUSE_REASON_LABELS: Record<AbuseReason, string> = {
  COPYRIGHT: 'It infringes my copyright',
  ILLEGAL: 'It is illegal content',
  MALWARE: 'It contains malware',
  PERSONAL_DATA: 'It exposes personal data',
  OTHER: 'Something else',
};

export const createAbuseReportSchema = z.object({
  reason: z.enum(ABUSE_REASONS),
  details: z.string().trim().max(2000).optional(),
  /** Optional, so a copyright owner can be reached about their claim. */
  contactEmail: z.string().trim().toLowerCase().email().max(254).optional().or(z.literal('')),
});

export type CreateAbuseReport = z.infer<typeof createAbuseReportSchema>;

export interface AbuseReportAcknowledgement {
  /** Shown to the reporter so they can refer to it. Not a lookup key. */
  reference: string;
  receivedAt: string;
}
