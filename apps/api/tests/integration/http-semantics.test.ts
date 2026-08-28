import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';
import { registerUser, uploadFile, type TestUser } from '../helpers/fixtures.js';

/**
 * The HTTP contract, checked against the status-code tables in Microsoft's REST
 * API design guide.
 *
 * These are the parts of an API that are easy to leave half-done and awkward to
 * notice: a 201 without a Location, a 404 where 405 belongs, a validation error
 * standing in for "I cannot read this format". Each one sends a client looking
 * in the wrong place.
 */

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client());
});

afterAll(closeDatabase);

describe('201 responses point at what they created', () => {
  it('returns Location for a new upload reservation', () => {
    return owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'holiday.png', contentType: 'image/png', size: 2048 })
      .expect(201)
      .expect((response) => {
        expect(response.headers['location']).toBe(`/api/v1/files/${response.body.file.id}`);
      });
  });

  it('answers 202 for a registration, because the account is not usable yet', async () => {
    const response = await client()
      .post('/api/v1/auth/register')
      .send({ email: 'located@example.com', password: 'A-sufficiently-long-1' })
      .expect(202);

    /*
      Not 201 and no Location: nothing addressable was created. The account
      exists as a row, but it holds no session and answers no request until the
      code sent to it comes back, so pointing a client at a resource it cannot
      fetch would be a lie told in a header.
    */
    expect(response.headers['location']).toBeUndefined();
    expect(response.body.email).toBe('located@example.com');
  });

  it('the Location it returns is fetchable', async () => {
    const created = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'holiday.png', contentType: 'image/png', size: 2048 })
      .expect(201);

    await owner.agent.get(created.headers['location']!).set(owner.auth).expect(200);
  });
});

describe('415 Unsupported Media Type', () => {
  it('rejects a body sent as something other than JSON', async () => {
    const response = await client()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/xml')
      .send('<login><email>a@b.co</email></login>')
      .expect(415);

    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('says the type was the problem, not a missing field', async () => {
    // The JSON parser ignores a body it cannot read, which without this check
    // surfaces as "email is required" and points at the wrong thing entirely.
    const response = await client()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'text/plain')
      .send('email=a@b.co')
      .expect(415);

    expect(response.body.error.message).toContain('application/json');
  });

  it('accepts JSON with a charset parameter', async () => {
    await client()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send({ email: 'nobody@example.com', password: 'wrong-password-here' })
      .expect(401);
  });

  it('leaves bodyless requests alone', async () => {
    await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
  });
});

describe('406 Not Acceptable', () => {
  it('refuses when the caller will not take JSON', async () => {
    const response = await owner.agent
      .get('/api/v1/files')
      .set(owner.auth)
      .set('Accept', 'application/xml')
      .expect(406);

    expect(response.body.error.code).toBe('NOT_ACCEPTABLE');
  });

  it.each(['application/json', '*/*', 'application/*', 'text/html, application/json;q=0.9'])(
    'accepts %s',
    async (accept) => {
      await owner.agent.get('/api/v1/files').set(owner.auth).set('Accept', accept).expect(200);
    },
  );

  it('does not apply to routes that answer with a redirect', async () => {
    // A browser fetching an <img> or following a download states what it wants
    // at the end of the redirect, not in the middle of it.
    const file = await uploadFile(owner);

    await owner.agent
      .get(`/api/v1/files/${file.id}/download`)
      .set(owner.auth)
      .set('Accept', 'application/octet-stream')
      .expect(302);
  });
});

describe('405 Method Not Allowed', () => {
  it('answers 405 with an Allow header for a real path addressed wrongly', async () => {
    const response = await owner.agent.delete('/api/v1/files').set(owner.auth).expect(405);

    expect(response.body.error.code).toBe('METHOD_NOT_ALLOWED');
    expect(response.headers['allow']).toContain('GET');
  });

  it('still answers 404 for a path that genuinely does not exist', async () => {
    const response = await owner.agent.get('/api/v1/nonexistent').set(owner.auth).expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('lists every method the path supports', async () => {
    const file = await uploadFile(owner);
    const response = await owner.agent.post(`/api/v1/files/${file.id}`).set(owner.auth).expect(405);

    const allow = response.headers['allow'] ?? '';
    expect(allow).toContain('GET');
    expect(allow).toContain('PATCH');
    expect(allow).toContain('DELETE');
  });
});

describe('resources carry links to what can be done next', () => {
  it('a private image advertises self, update, delete, download and preview', async () => {
    const file = await uploadFile(owner, { filename: 'holiday.png' });

    expect(file.links.self).toEqual({ href: `/api/v1/files/${file.id}`, method: 'GET' });
    expect(file.links.update.method).toBe('PATCH');
    expect(file.links.delete.method).toBe('DELETE');
    expect(file.links.download.href).toBe(`/api/v1/files/${file.id}/download`);
    expect(file.links.preview?.href).toBe(`/api/v1/files/${file.id}/preview-url`);
    // Not shared, so there is nothing to link to.
    expect(file.links.share).toBeUndefined();
  });

  it('a text file advertises no preview, because it has none', async () => {
    const file = await uploadFile(owner, {
      filename: 'notes.txt',
      contentType: 'text/plain',
      bytes: Buffer.from('plain words\n'),
    });

    expect(file.links.preview).toBeUndefined();
  });

  it('a shared file gains a share link and loses it again', async () => {
    const file = await uploadFile(owner, { filename: 'holiday.png' });

    const shared = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(200);
    expect(shared.body.links.share.href).toBe(`/api/v1/shares/${shared.body.share.token}`);

    const withdrawn = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ visibility: 'PRIVATE' })
      .expect(200);
    expect(withdrawn.body.links.share).toBeUndefined();
  });

  it('the links it advertises actually resolve', async () => {
    const file = await uploadFile(owner, { filename: 'holiday.png' });

    await owner.agent.get(file.links.self.href).set(owner.auth).expect(200);
    await owner.agent.get(file.links.downloadUrl.href).set(owner.auth).expect(200);
    await owner.agent.get(file.links.preview!.href).set(owner.auth).expect(200);
  });
});

describe('renaming cannot change what a file claims to be', () => {
  it('refuses an extension that contradicts the verified type', async () => {
    const file = await uploadFile(owner, { filename: 'holiday.png' });

    const response = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ filename: 'holiday.pdf' })
      .expect(400);

    expect(response.body.error.details?.[0]?.path).toBe('body.filename');
  });

  it('allows a rename that keeps the extension consistent', async () => {
    const file = await uploadFile(owner, { filename: 'holiday.png' });

    const response = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ filename: 'last summer.png' })
      .expect(200);

    expect(response.body.filename).toBe('last summer.png');
  });
});
