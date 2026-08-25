import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';
import { registerUser, uploadFile } from '../helpers/fixtures.js';
import { PNG_BYTES } from '../helpers/fixtures.js';

const CREDENTIALS = { email: 'rudy@example.com', password: 'a-sufficiently-long-1' };

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('POST /api/v1/auth/register', () => {
  it('creates an account and starts a session', async () => {
    const response = await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);

    expect(response.body.user.email).toBe(CREDENTIALS.email);
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(response.body.expiresIn).toBe(900);
  });

  it('never returns the password hash', async () => {
    const response = await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
    expect(JSON.stringify(response.body)).not.toContain('argon2');
    expect(response.body.user).not.toHaveProperty('passwordHash');
  });

  it('puts the refresh token in an httpOnly cookie, not in the body', async () => {
    const response = await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);

    const cookie = response.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('sfs_refresh_token=');
    // Out of reach of any script on the page: a single XSS must not yield a
    // 30-day session.
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(response.body).not.toHaveProperty('refreshToken');
  });

  it('rejects a duplicate email', async () => {
    await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
    const response = await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(409);
    expect(response.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('treats emails as case-insensitive when detecting duplicates', async () => {
    await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
    await client()
      .post('/api/v1/auth/register')
      .send({ ...CREDENTIALS, email: 'RUDY@Example.com' })
      .expect(409);
  });

  it('reports every invalid field at once rather than one at a time', async () => {
    const response = await client()
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', password: 'short' })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const paths = response.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toContain('body.email');
    expect(paths).toContain('body.password');
  });

  it('includes a request id that matches the response header', async () => {
    const response = await client().post('/api/v1/auth/register').send({}).expect(400);
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });
});

describe('POST /api/v1/auth/login', () => {
  beforeEach(async () => {
    await client().post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
  });

  it('accepts correct credentials', async () => {
    const response = await client().post('/api/v1/auth/login').send(CREDENTIALS).expect(200);
    expect(response.body.accessToken).toEqual(expect.any(String));
  });

  it('answers identically for a wrong password and an unknown account', async () => {
    // Any difference here — status, code, or message — is a user-enumeration
    // oracle.
    const wrongPassword = await client()
      .post('/api/v1/auth/login')
      .send({ ...CREDENTIALS, password: 'wrong-password-here-1' })
      .expect(401);

    const unknownAccount = await client()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-here-1' })
      .expect(401);

    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknownAccount.body.error.code).toBe(wrongPassword.body.error.code);
    expect(unknownAccount.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('does not apply the registration password policy to existing accounts', async () => {
    // Tightening the policy later must not lock people out of their own data.
    const response = await client()
      .post('/api/v1/auth/login')
      .send({ email: CREDENTIALS.email, password: 'x' })
      .expect(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('POST /api/v1/auth/refresh', () => {
  it('rotates the refresh token on every use', async () => {
    const agent = client();
    const registration = await agent.post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
    const firstCookie = registration.headers['set-cookie']?.[0];

    const refreshed = await agent.post('/api/v1/auth/refresh').expect(200);
    const secondCookie = refreshed.headers['set-cookie']?.[0];

    expect(secondCookie).not.toBe(firstCookie);
    expect(refreshed.body.accessToken).toEqual(expect.any(String));
  });

  it('revokes the whole session family when a rotated token is replayed', async () => {
    const agent = client();
    await agent.post('/api/v1/auth/register').send(CREDENTIALS).expect(201);

    // Capture the token before it is rotated, the way a thief would hold a copy.
    const login = await agent.post('/api/v1/auth/login').send(CREDENTIALS).expect(200);
    const stolen = extractRefreshCookie(login.headers['set-cookie']);

    await agent.post('/api/v1/auth/refresh').expect(200);

    const replay = await client()
      .post('/api/v1/auth/refresh')
      .set('Cookie', `sfs_refresh_token=${stolen}`)
      .expect(401);
    expect(replay.body.error.code).toBe('SESSION_REVOKED');

    // The legitimate client is signed out too. Once two parties hold the token
    // there is no way to tell which one is the owner, so both are stopped.
    const legitimate = await agent.post('/api/v1/auth/refresh').expect(401);
    expect(legitimate.body.error.code).toBe('SESSION_REVOKED');
  });

  it('clears the cookie when the token cannot be used', async () => {
    const response = await client()
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'sfs_refresh_token=not-a-real-token')
      .expect(401);

    expect(response.headers['set-cookie']?.[0]).toContain('sfs_refresh_token=;');
  });

  it('rejects a request with no cookie at all', async () => {
    const response = await client().post('/api/v1/auth/refresh').expect(401);
    expect(response.body.error.code).toBe('TOKEN_INVALID');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('invalidates the session it was called with', async () => {
    const agent = client();
    await agent.post('/api/v1/auth/register').send(CREDENTIALS).expect(201);

    await agent.post('/api/v1/auth/logout').expect(204);
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('leaves other devices signed in', async () => {
    const phone = client();
    const laptop = client();
    await phone.post('/api/v1/auth/register').send(CREDENTIALS).expect(201);
    await laptop.post('/api/v1/auth/login').send(CREDENTIALS).expect(200);

    await phone.post('/api/v1/auth/logout').expect(204);

    await laptop.post('/api/v1/auth/refresh').expect(200);
  });

  it('signs out everywhere when asked to', async () => {
    const phone = client();
    const laptop = client();
    const user = await registerUser(phone, CREDENTIALS);
    await laptop.post('/api/v1/auth/login').send(CREDENTIALS).expect(200);

    await phone.post('/api/v1/auth/logout-all').set(user.auth).expect(204);

    await laptop.post('/api/v1/auth/refresh').expect(401);
  });

  it('succeeds even when there is nothing to sign out of', async () => {
    // Logout is idempotent; a client clearing a stale session must not see an
    // error it cannot act on.
    await client().post('/api/v1/auth/logout').expect(204);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('reports the profile and an empty storage usage', async () => {
    const user = await registerUser(client(), CREDENTIALS);
    const response = await user.agent.get('/api/v1/auth/me').set(user.auth).expect(200);

    expect(response.body.user.email).toBe(CREDENTIALS.email);
    expect(response.body.storage).toEqual({
      usedBytes: 0,
      quotaBytes: 20971520,
      fileCount: 0,
    });
  });

  it('counts only files that finished uploading', async () => {
    const user = await registerUser(client(), CREDENTIALS);
    await uploadFile(user, { bytes: PNG_BYTES });

    // A reservation that never completed must not consume the user's quota
    // forever.
    await user.agent
      .post('/api/v1/files/uploads')
      .set(user.auth)
      .send({ filename: 'never-arrives.png', contentType: 'image/png', size: 4096 })
      .expect(201);

    const response = await user.agent.get('/api/v1/auth/me').set(user.auth).expect(200);
    expect(response.body.storage.fileCount).toBe(1);
    expect(response.body.storage.usedBytes).toBe(PNG_BYTES.byteLength);
  });

  it('requires authentication', async () => {
    const response = await client().get('/api/v1/auth/me').expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

function extractRefreshCookie(setCookie: string | string[] | undefined): string {
  const headers = typeof setCookie === 'string' ? [setCookie] : (setCookie ?? []);
  const header = headers.find((value) => value.startsWith('sfs_refresh_token='));
  if (!header) throw new Error('No refresh cookie was set');
  return header.split(';')[0]!.split('=')[1]!;
}
