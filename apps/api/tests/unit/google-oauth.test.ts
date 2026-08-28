import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createAuthorizationRequest, googleSignInIsConfigured } from '../../src/modules/auth/google.js';

/**
 * The half of Google sign-in that can be proved without Google.
 *
 * Everything here is about the request this server builds and the secrets it
 * keeps: the parts that make the round trip safe are decided before anyone
 * leaves for accounts.google.com, and they are the parts a test can pin down.
 * The exchange itself needs a real authorization code, so it is exercised by
 * hand against a configured client rather than mocked into a shape that proves
 * only that the mock was called.
 */

describe('the Google authorization request', () => {
  it('is not offered at all unless a client is configured', () => {
    // The test environment sets no client. A deployment without one answers 404
    // on the routes and the web app draws no button, rather than starting a
    // flow it cannot finish.
    expect(googleSignInIsConfigured()).toBe(false);
  });

  it('carries state, PKCE and only the scopes this product needs', () => {
    // Built without a configured client on purpose: everything asserted below
    // is decided by this server before anyone leaves for Google, and none of it
    // depends on which client id is in play.
    const request = createAuthorizationRequest();
    const url = new URL(request.url);
    const params = url.searchParams;

    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(params.get('response_type')).toBe('code');

    /*
      Without `state`, anyone can hand a signed-in person a link that completes
      the attacker's Google login inside the victim's browser, and the victim
      then files everything into an account somebody else holds.
    */
    expect(params.get('state')).toBe(request.state);
    expect(request.state.length).toBeGreaterThanOrEqual(32);

    // The verifier never leaves this server; only its digest travels.
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toBe(
      createHash('sha256').update(request.codeVerifier).digest('base64url'),
    );
    expect(request.url).not.toContain(request.codeVerifier);

    // Identity and nothing else: no Drive scope, no contacts, nothing that
    // would make the consent screen ask for more than a sign-in is worth.
    expect(params.get('scope')).toBe('openid email profile');
  });

  it('mints a different state and verifier every time', () => {
    const first = createAuthorizationRequest();
    const second = createAuthorizationRequest();

    // A reused state is a state an attacker can predict, which is the same as
    // having none at all.
    expect(first.state).not.toBe(second.state);
    expect(first.codeVerifier).not.toBe(second.codeVerifier);
  });
});
