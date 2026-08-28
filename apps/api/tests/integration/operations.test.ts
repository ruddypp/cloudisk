import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';

/**
 * The parts of the service that nothing in the product calls, and that a
 * deployment depends on entirely: the probes an orchestrator reads, and the
 * headers a browser reads.
 *
 * Both are easy to leave untested precisely because no feature exercises them —
 * and both fail silently. A readiness probe that always answers 200 gets
 * traffic routed to an instance that cannot reach its database; a missing
 * security header is invisible until it is exploited.
 */

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('health probes', () => {
  it('answers liveness without touching any dependency', async () => {
    // Liveness must not fail because Postgres blipped: that would have an
    // orchestrator restart a perfectly healthy process.
    const response = await client().get('/healthz').expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.uptimeSeconds).toEqual(expect.any(Number));
  });

  it('answers readiness only when the database and the bucket are both reachable', async () => {
    const response = await client().get('/readyz').expect(200);

    expect(response.body.status).toBe('ready');
    expect(response.body.checks).toEqual({ database: 'ok', storage: 'ok' });
  });

  it('names which dependency it checked, so a failure points somewhere', async () => {
    const response = await client().get('/readyz').expect(200);
    expect(Object.keys(response.body.checks).sort()).toEqual(['database', 'storage']);
  });

  it('needs no authentication, because a probe has no session', async () => {
    await client().get('/healthz').expect(200);
    await client().get('/readyz').expect(200);
  });
});

describe('security headers', () => {
  it('forbids the browser from guessing a content type', async () => {
    // Without this, a response the server labelled `application/json` can still
    // be sniffed and executed as something else.
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses to be framed', async () => {
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('sends a policy that permits nothing, since the API renders no HTML', async () => {
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('leaks no referrer to another origin', async () => {
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['referrer-policy']).toBe('no-referrer');
  });

  it('does not announce what it is built with', async () => {
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('gives every response an id that ties it to a log line', async () => {
    const response = await client().get('/healthz').expect(200);
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('echoes a caller-supplied request id, for tracing across services', async () => {
    const response = await client()
      .get('/healthz')
      .set('X-Request-Id', 'trace-abc-123')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('trace-abc-123');
  });

  it('refuses a request id that would be unsafe to echo into a header', async () => {
    // The value is reflected in a response header and written to logs, so it is
    // taken only when it looks like an id and generated otherwise.
    const response = await client()
      .get('/healthz')
      .set('X-Request-Id', 'bad value with spaces')
      .expect(200);

    expect(response.headers['x-request-id']).not.toBe('bad value with spaces');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('cross-origin access', () => {
  it('allows the configured web origin', async () => {
    const response = await client()
      .get('/healthz')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    // Credentials must be allowed, because the refresh cookie rides along.
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('refuses an origin that is not on the list', async () => {
    // Reflecting whatever Origin arrives would let any site on the internet make
    // authenticated calls on a signed-in user's behalf, since credentials are
    // allowed.
    const response = await client().get('/healthz').set('Origin', 'https://evil.example');

    expect(response.status).toBe(403);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves callers that send no origin at all', async () => {
    // curl, a server-to-server call, a health probe.
    await client().get('/healthz').expect(200);
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'answers a %s preflight from the web app',
    async (method) => {
      /*
        Every method the API routes must survive a preflight, and the suite is
        the only place that gets checked: these tests call the app directly, so
        a missing method is invisible everywhere except a real browser. PUT was
        missing when the avatar route was added, and showed up to a person as
        "could not reach the server".
      */
      const response = await client()
        .options('/api/v1/users/me/avatar')
        .set('Origin', 'http://localhost:3000')
        .set('Access-Control-Request-Method', method)
        .set('Access-Control-Request-Headers', 'content-type,authorization');

      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-methods']).toContain(method);
    },
  );
});
