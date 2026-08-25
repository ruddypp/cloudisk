import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SHARE_TOKEN_LENGTH } from '@sfs/contracts';

/**
 * Secret generation and comparison.
 *
 * All tokens come from `crypto.randomBytes` — never `Math.random`, never a
 * counter, never a UUID. Share tokens in particular are the only thing standing
 * between a public link and the file behind it.
 */

/** 256 bits of entropy, base64url encoded to 43 URL-safe characters. */
export function generateShareToken(): string {
  const token = randomBytes(32).toString('base64url');
  /* c8 ignore next 3 -- structural guarantee, kept as a tripwire */
  if (token.length !== SHARE_TOKEN_LENGTH) {
    throw new Error(`Share token length changed unexpectedly: ${token.length}`);
  }
  return token;
}

/** Opaque refresh token; also 256 bits. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Refresh tokens are stored as digests. They are high-entropy random values,
 * not passwords, so a plain SHA-256 is the right primitive: there is nothing to
 * brute-force, and lookups must stay indexable.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time comparison for secrets of equal expected length. */
export function safeCompare(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, 'utf8');
  const bufferB = Buffer.from(b, 'utf8');
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
