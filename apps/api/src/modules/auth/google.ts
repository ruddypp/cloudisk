import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../../config/env.js';

/**
 * Google sign-in, as an OAuth 2.0 authorization code flow with PKCE.
 *
 * Three things here are the security of the whole feature, and none of them is
 * optional:
 *
 *   1. **State.** A random value goes out with the redirect and comes back with
 *      the code; the copy this server kept lives in an httpOnly cookie. Without
 *      it, anyone can hand a signed-in person a link that completes *their*
 *      Google login into the victim's browser — login CSRF, which quietly ends
 *      with the attacker's account holding the victim's files.
 *   2. **PKCE.** The verifier never leaves this server; only its SHA-256 goes
 *      to Google. An authorization code intercepted in transit is then useless
 *      without it. It is not strictly required for a confidential client, and
 *      it costs nothing.
 *   3. **The id token is verified, not decoded.** Its signature is checked
 *      against Google's published keys, and the issuer and audience are pinned.
 *      Reading the claims out of an unverified JWT would accept one anybody
 *      could write.
 */

const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** Fetched once and cached by `jose`, which also handles key rotation. */
const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export interface GoogleIdentity {
  /** Google's stable id for this person. The email may change; this does not. */
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

export interface AuthorizationRequest {
  url: string;
  state: string;
  codeVerifier: string;
}

/** True when the deployment has been given a client to talk to. */
export function googleSignInIsConfigured(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
}

/** Builds the URL to send someone to, and the secrets to check them by. */
export function createAuthorizationRequest(): AuthorizationRequest {
  const state = randomBytes(32).toString('base64url');
  const codeVerifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(codeVerifier).digest('base64url');

  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID!);
  url.searchParams.set('redirect_uri', env.GOOGLE_REDIRECT_URI!);
  url.searchParams.set('response_type', 'code');
  // Only what this product needs: who they are and where to reach them. No
  // Drive scope, no contacts, nothing that would make the consent screen ask
  // for more than the sign-in is worth.
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  // Google returns a refresh token this product has no use for, so it is not
  // requested: `prompt=select_account` without `access_type=offline`.
  url.searchParams.set('prompt', 'select_account');

  return { url: url.toString(), state, codeVerifier };
}

/**
 * Exchanges an authorization code for a verified identity.
 *
 * Returns null rather than throwing on anything Google refuses: the caller
 * turns that into one answer for every failure, so a callback cannot be used to
 * probe which codes or clients are real.
 */
export async function exchangeCode(
  code: string,
  codeVerifier: string,
): Promise<GoogleIdentity | null> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: env.GOOGLE_REDIRECT_URI!,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) return null;

  const payload = (await response.json()) as { id_token?: string };
  if (!payload.id_token) return null;

  try {
    const { payload: claims } = await jwtVerify(payload.id_token, jwks, {
      issuer: ISSUERS,
      audience: env.GOOGLE_CLIENT_ID!,
    });

    const email = typeof claims['email'] === 'string' ? claims['email'].toLowerCase() : null;
    if (!claims.sub || !email) return null;

    return {
      subject: claims.sub,
      email,
      // Google sends this as a boolean or as the string "true" depending on
      // the flow; an unverified address must not be trusted either way.
      emailVerified: claims['email_verified'] === true || claims['email_verified'] === 'true',
      name: typeof claims['name'] === 'string' ? claims['name'] : null,
    };
  } catch {
    return null;
  }
}
