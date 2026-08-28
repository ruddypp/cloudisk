import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { PNG_BYTES, TEST_PASSWORD, ZIP_BYTES, registerUser, type TestUser } from '../helpers/fixtures.js';
import { prisma } from '../../src/lib/prisma.js';

/**
 * `/users/me` — the account as a resource the person who owns it can change.
 *
 * The theme running through these cases is that an avatar is still an upload:
 * it is inspected, capped, and stored under a key the server chose. A profile
 * picture that skipped those checks would be the one file in the product that
 * a browser renders inline without anyone having read its bytes.
 */

let user: TestUser;

beforeEach(async () => {
  await resetDatabase();
  storage.reset();
  user = await registerUser(client());
});

afterAll(closeDatabase);

describe('PATCH /api/v1/users/me', () => {
  it('changes the display name', async () => {
    const response = await user.agent
      .patch('/api/v1/users/me')
      .set(user.auth)
      .send({ displayName: 'Rudy Paningal' })
      .expect(200);

    expect(response.body.displayName).toBe('Rudy Paningal');
  });

  it('clears the display name when explicitly asked to', async () => {
    // `null` means remove, `undefined` means leave alone. Both are real
    // intentions and the contract keeps them apart.
    const response = await user.agent
      .patch('/api/v1/users/me')
      .set(user.auth)
      .send({ displayName: null })
      .expect(200);

    expect(response.body.displayName).toBeNull();
  });

  it('stores preferences and reports them with the session', async () => {
    await user.agent
      .patch('/api/v1/users/me')
      .set(user.auth)
      .send({ preferences: { defaultView: 'list', defaultVisibility: 'PUBLIC' } })
      .expect(200);

    const me = await user.agent.get('/api/v1/auth/me').set(user.auth).expect(200);
    expect(me.body.user.preferences).toEqual({ defaultView: 'list', defaultVisibility: 'PUBLIC' });
  });

  it('refuses a request that asks for nothing', async () => {
    await user.agent.patch('/api/v1/users/me').set(user.auth).send({}).expect(400);
  });

  it('refuses a display name longer than the column', async () => {
    await user.agent
      .patch('/api/v1/users/me')
      .set(user.auth)
      .send({ displayName: 'x'.repeat(81) })
      .expect(400);
  });

  it('requires authentication', async () => {
    await client().patch('/api/v1/users/me').send({ displayName: 'Nobody' }).expect(401);
  });
});

describe('PUT /api/v1/users/me/avatar', () => {
  it('stores an image and hands back a URL for it', async () => {
    const response = await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES)
      .expect(200);

    expect(response.body.avatarUrl).toEqual(expect.any(String));
    expect(storage.objectCount()).toBe(1);
  });

  it('rejects bytes that are not the image type they claim to be', async () => {
    // Declared as a PNG, actually a ZIP. The declaration is not consulted at
    // all — the signature is.
    const response = await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(ZIP_BYTES)
      .expect(415);

    expect(response.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(storage.objectCount()).toBe(0);
  });

  it('rejects a content type outside the three it accepts', async () => {
    const response = await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/svg+xml')
      .send('<svg xmlns="http://www.w3.org/2000/svg"/>')
      .expect(415);

    // SVG is a document that can carry script, and an avatar is the one image
    // this product serves inline. It is not on the list.
    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('refuses an empty body', async () => {
    const response = await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(0))
      .expect(400);

    expect(response.body.error.code).toBe('FILE_EMPTY');
  });

  it('removes the previous image when a new one replaces it', async () => {
    const first = await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES)
      .expect(200);

    await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES)
      .expect(200);

    const second = await prisma.user.findUnique({ where: { id: user.userId } });
    // One object, not two: the old one is gone rather than left paid for.
    expect(storage.objectCount()).toBe(1);
    expect(second?.avatarKey).toEqual(expect.any(String));
    expect(first.body.avatarUrl).not.toBe(second?.avatarKey);
  });

  it('deletes the object when the avatar is removed', async () => {
    await user.agent
      .put('/api/v1/users/me/avatar')
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES)
      .expect(200);

    const response = await user.agent.delete('/api/v1/users/me/avatar').set(user.auth).expect(200);

    expect(response.body.avatarUrl).toBeNull();
    expect(storage.objectCount()).toBe(0);
  });

  it('requires authentication', async () => {
    await client()
      .put('/api/v1/users/me/avatar')
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES)
      .expect(401);
  });
});

describe('POST /api/v1/users/me/password', () => {
  const NEW_PASSWORD = 'A-brand-new-secret-2';

  it('changes the password and lets the new one sign in', async () => {
    await user.agent
      .post('/api/v1/users/me/password')
      .set(user.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })
      .expect(204);

    await client()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: NEW_PASSWORD })
      .expect(200);

    await client()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(401);
  });

  it('refuses without the current password', async () => {
    const response = await user.agent
      .post('/api/v1/users/me/password')
      .set(user.auth)
      .send({ currentPassword: 'not-the-right-one', newPassword: NEW_PASSWORD })
      .expect(401);

    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('holds the new password to the current policy', async () => {
    await user.agent
      .post('/api/v1/users/me/password')
      .set(user.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'nosymbolsorcaps1' })
      .expect(400);
  });

  it('refuses to set the password it already has', async () => {
    await user.agent
      .post('/api/v1/users/me/password')
      .set(user.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD })
      .expect(400);
  });

  it('ends every other session but the one making the change', async () => {
    // Somebody changing a password often believes another party has it.
    // Leaving those sessions alive would make the change ceremonial.
    const otherDevice = client();
    await otherDevice
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);

    await user.agent
      .post('/api/v1/users/me/password')
      .set(user.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })
      .expect(204);

    await otherDevice.post('/api/v1/auth/refresh').expect(401);
    await user.agent.get('/api/v1/auth/me').set(user.auth).expect(200);
  });
});
