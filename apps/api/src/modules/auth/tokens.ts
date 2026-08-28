import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { env } from '../../config/env.js';
import { ERROR_CODES } from '@sfs/contracts';
import { UnauthorizedError } from '../../lib/errors.js';

/**
 * Access tokens.
 *
 * Deliberately short-lived and *not* checked against the database on each
 * request: that is the whole point of a stateless token, and it is what lets the
 * API scale horizontally without a shared session store. Revocation is handled
 * on the refresh token, which is stateful — so the worst case for a revoked
 * session is one remaining access-token lifetime.
 */

const ISSUER = 'sfs-api';
const AUDIENCE = 'sfs-web';
const ALGORITHM = 'HS256';

const secretKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export interface AccessTokenClaims extends JWTPayload {
  sub: string;
  email: string;
  /** Session id, so a token can be traced back to the login that produced it. */
  sid: string;
}

export async function signAccessToken(input: {
  userId: string;
  email: string;
  sessionId: string;
}): Promise<{ token: string; expiresIn: number }> {
  const expiresIn = env.ACCESS_TOKEN_TTL_SECONDS;
  const now = Math.floor(Date.now() / 1000);

  const token = await new SignJWT({ email: input.email, sid: input.sessionId })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setSubject(input.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + expiresIn)
    .sign(secretKey);

  return { token, expiresIn };
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, secretKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      // Pinning the algorithm blocks `alg: none` and HS/RS confusion attacks.
      algorithms: [ALGORITHM],
      clockTolerance: 5,
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload['email'] !== 'string' ||
      typeof payload['sid'] !== 'string'
    ) {
      throw new UnauthorizedError(ERROR_CODES.TOKEN_INVALID, 'Malformed access token');
    }

    return payload as AccessTokenClaims;
  } catch (error) {
    if (error instanceof UnauthorizedError) throw error;
    const code =
      error instanceof Error && error.name === 'JWTExpired'
        ? ERROR_CODES.TOKEN_EXPIRED
        : ERROR_CODES.TOKEN_INVALID;
    throw new UnauthorizedError(
      code,
      code === ERROR_CODES.TOKEN_EXPIRED ? 'Access token has expired' : 'Access token is invalid',
    );
  }
}
