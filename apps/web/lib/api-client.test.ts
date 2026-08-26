import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiRequest,
  getAccessToken,
  setAccessToken,
  setSessionExpiredHandler,
} from './api-client';

/**
 * The API client's token handling.
 *
 * This is the part of the frontend where a mistake is invisible until it is in
 * front of real users: a refresh storm that logs someone out mid-session, or a
 * retry loop against a session that is already gone. None of it is visible on
 * screen, so it is asserted here.
 */

interface StubResponse {
  status: number;
  body?: unknown;
}

/** Queues responses in order and records what was asked for. */
function stubFetch(responses: StubResponse[]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let index = 0;

  const fetchStub = vi.fn((url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;

    return Promise.resolve({
      ok: next!.status >= 200 && next!.status < 300,
      status: next!.status,
      json: () => Promise.resolve(next!.body ?? {}),
    } as Response);
  });

  vi.stubGlobal('fetch', fetchStub);
  return { calls, fetchStub };
}

const session = { accessToken: 'fresh-token' };

/**
 * Runs a request that is expected to fail and hands back the error.
 *
 * Also asserts that it failed at all: a bare `.catch()` would let a request
 * that unexpectedly succeeded slip through with nothing to show for it.
 */
async function failureOf(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (caught) {
    return caught as ApiError;
  }
  throw new Error('Expected the request to fail, but it resolved');
}

const authFailure = {
  status: 401,
  body: { error: { code: 'TOKEN_EXPIRED', message: 'Access token has expired', requestId: 'r1' } },
};

beforeEach(() => {
  setAccessToken(null);
  setSessionExpiredHandler(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the access token', () => {
  it('is held in memory and sent as a bearer header', async () => {
    setAccessToken('token-abc');
    const { calls } = stubFetch([{ status: 200, body: { items: [] } }]);

    await apiRequest('/api/v1/files');

    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-abc');
  });

  it('is omitted from calls that are explicitly unauthenticated', async () => {
    setAccessToken('token-abc');
    const { calls } = stubFetch([{ status: 200, body: session }]);

    await apiRequest('/api/v1/auth/login', { method: 'POST', body: {}, authenticated: false });

    expect(new Headers(calls[0]!.init.headers).get('Authorization')).toBeNull();
  });

  it('travels with credentials, so the refresh cookie goes along', async () => {
    const { calls } = stubFetch([{ status: 200, body: {} }]);
    await apiRequest('/api/v1/files');
    expect(calls[0]!.init.credentials).toBe('include');
  });
});

describe('recovering from an expired access token', () => {
  it('refreshes once and replays the original request', async () => {
    setAccessToken('stale');
    const { calls } = stubFetch([
      authFailure,
      { status: 200, body: session },
      { status: 200, body: { items: ['ok'] } },
    ]);

    const result = await apiRequest<{ items: string[] }>('/api/v1/files');

    expect(result.items).toEqual(['ok']);
    expect(calls.map((call) => call.url.split('/api/v1')[1])).toEqual([
      '/files',
      '/auth/refresh',
      '/files',
    ]);
    // The replay carries the token the refresh returned, not the stale one.
    expect(new Headers(calls[2]!.init.headers).get('Authorization')).toBe('Bearer fresh-token');
  });

  it('does not retry more than once', async () => {
    // Otherwise a genuinely dead session becomes an infinite loop against the
    // server rather than an error the caller can act on.
    setAccessToken('stale');
    const { calls } = stubFetch([authFailure, { status: 200, body: session }, authFailure]);

    await expect(apiRequest('/api/v1/files')).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(3);
  });
});

describe('concurrent requests failing together', () => {
  it('shares one refresh between them', async () => {
    /**
     * The reason this matters: refresh tokens rotate, and the API treats a
     * replayed token as theft by revoking the whole session family. Two
     * simultaneous refreshes would therefore log the user out — the very thing
     * refreshing exists to prevent.
     */
    setAccessToken('stale');
    const { calls } = stubFetch([
      authFailure,
      authFailure,
      authFailure,
      { status: 200, body: session },
      { status: 200, body: { ok: true } },
    ]);

    await Promise.all([
      apiRequest('/api/v1/files'),
      apiRequest('/api/v1/auth/me'),
      apiRequest('/api/v1/files?limit=1'),
    ]);

    const refreshes = calls.filter((call) => call.url.endsWith('/auth/refresh'));
    expect(refreshes).toHaveLength(1);
  });
});

describe('a session that cannot be recovered', () => {
  it('clears the token and reports the failure to whoever is listening', async () => {
    setAccessToken('stale');
    const expired = vi.fn();
    setSessionExpiredHandler(expired);

    stubFetch([authFailure, { status: 401, body: {} }]);

    await expect(apiRequest('/api/v1/files')).rejects.toBeInstanceOf(ApiError);

    expect(expired).toHaveBeenCalledOnce();
    expect(getAccessToken()).toBeNull();
  });

  it('stays quiet when the request never claimed to be authenticated', async () => {
    // A failed sign-in is a wrong password, not an expired session.
    const expired = vi.fn();
    setSessionExpiredHandler(expired);
    stubFetch([{ status: 401, body: {} }]);

    await expect(
      apiRequest('/api/v1/auth/login', { method: 'POST', body: {}, authenticated: false }),
    ).rejects.toBeInstanceOf(ApiError);

    expect(expired).not.toHaveBeenCalled();
  });
});

describe('turning a failure into something a person can read', () => {
  it('carries the code, message and request id from the envelope', async () => {
    stubFetch([
      {
        status: 409,
        body: {
          error: {
            code: 'QUOTA_EXCEEDED',
            message: 'This upload would exceed your storage quota',
            requestId: 'abc-123',
          },
        },
      },
    ]);

    const error = await failureOf(
      apiRequest('/api/v1/files/uploads', {
        method: 'POST',
        body: {},
        authenticated: false,
      }),
    );

    expect(error.code).toBe('QUOTA_EXCEEDED');
    expect(error.status).toBe(409);
    expect(error.requestId).toBe('abc-123');
  });

  it('finds the message for a named field', async () => {
    stubFetch([
      {
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'The request payload is invalid',
            details: [{ path: 'body.filename', message: 'This file extension is not allowed' }],
            requestId: 'r2',
          },
        },
      },
    ]);

    const error = await failureOf(
      apiRequest('/api/v1/files/uploads', {
        method: 'POST',
        body: {},
        authenticated: false,
      }),
    );

    expect(error.fieldError('filename')).toBe('This file extension is not allowed');
    expect(error.fieldError('size')).toBeUndefined();
  });

  it('survives a response that is not the envelope at all', async () => {
    // A proxy timing out returns HTML. The client must still produce an
    // ApiError rather than throw while parsing one.
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 502,
          json: () => Promise.reject(new Error('not json')),
        } as unknown as Response),
      ),
    );

    const error = await failureOf(apiRequest('/api/v1/files', { authenticated: false }));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.message).toContain('502');
  });

  it('reports a network failure as such rather than as a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    const error = await failureOf(apiRequest('/api/v1/files', { authenticated: false }));

    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBe(0);
  });
});

describe('responses with no body', () => {
  it('resolves rather than trying to parse nothing', async () => {
    stubFetch([{ status: 204 }]);
    await expect(apiRequest('/api/v1/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });
});
