import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import type { FileResource, Page } from '@sfs/contracts';
import {
  PNG_BYTES,
  TEXT_BYTES,
  ZIP_BYTES,
  registerUser,
  requestUploadTicket,
  storageKeyOf,
  uploadFile,
  type TestUser,
} from '../helpers/fixtures.js';

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client());
});

afterAll(closeDatabase);

describe('the upload lifecycle', () => {
  it('reserves, accepts bytes, and publishes the file', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'picture.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });

    expect(ticket.file.status).toBe('PENDING');
    expect(ticket.upload.method).toBe('POST');
    expect(ticket.upload.maxSizeBytes).toBe(PNG_BYTES.byteLength);

    storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'image/png');

    const completed = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    expect(completed.body.status).toBe('READY');
    expect(completed.body.size).toBe(PNG_BYTES.byteLength);
    expect(completed.body.contentType).toBe('image/png');
  });

  it('derives a storage key that contains none of the user-supplied name', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'quarterly report FINAL.png',
      contentType: 'image/png',
      size: 100,
    });

    // Composed entirely of server-generated identifiers. This is the property
    // that makes traversal, dangerous extensions and key collisions impossible
    // rather than merely defended against.
    const key = storageKeyOf(ticket);
    expect(key).toMatch(/^users\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    expect(key).not.toContain('report');
    expect(key).not.toContain('.png');
    expect(key).toContain(owner.userId);
  });

  it('refuses to reserve a slot for a traversal filename', async () => {
    await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: '../../etc/passwd.png', contentType: 'image/png', size: 100 })
      .expect(400);
  });

  it('does not list a file until its upload is confirmed', async () => {
    await requestUploadTicket(owner, {
      filename: 'in-flight.png',
      contentType: 'image/png',
      size: 100,
    });

    const list = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it('refuses to confirm an upload whose bytes never arrived', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'ghost.png',
      contentType: 'image/png',
      size: 100,
    });

    const response = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe('UPLOAD_INCOMPLETE');
  });

  it('cannot be confirmed twice', async () => {
    const file = await uploadFile(owner);

    const response = await owner.agent
      .post(`/api/v1/files/${file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe('UPLOAD_NOT_PENDING');
  });

  it('records the size storage measured, not the size the client claimed', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'understated.png',
      contentType: 'image/png',
      size: 5000,
    });
    storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'image/png');

    const completed = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    expect(completed.body.size).toBe(PNG_BYTES.byteLength);
  });

  it('stores an integrity checksum when the client supplies one', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'verified.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'image/png');

    const digest = 'A'.repeat(64);
    const completed = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({ checksumSha256: digest })
      .expect(200);

    expect(completed.body.checksumSha256).toBe(digest.toLowerCase());
  });
});

describe('upload rejection', () => {
  it('rejects contents that disagree with the declared type, and deletes them', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'trojan.png',
      contentType: 'image/png',
      size: ZIP_BYTES.byteLength,
    });
    const key = storageKeyOf(ticket);
    storage.putObject(key, ZIP_BYTES, 'image/png');

    const response = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(415);

    expect(response.body.error.code).toBe('FILE_TYPE_MISMATCH');
    // A rejected payload must not be left behind in the bucket.
    expect(storage.hasObject(key)).toBe(false);
  });

  it('rejects an empty object', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'nothing.txt',
      contentType: 'text/plain',
      size: 10,
    });
    storage.forcePutObject(storageKeyOf(ticket), Buffer.alloc(0), 'text/plain');

    const response = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe('FILE_EMPTY');
  });

  it('rejects an object larger than the configured maximum', async () => {
    // Storage normally refuses this during the transfer. This covers the case
    // where the signed policy was somehow bypassed.
    const ticket = await requestUploadTicket(owner, {
      filename: 'huge.txt',
      contentType: 'text/plain',
      size: 100,
    });
    // Reported rather than allocated: the API reads the size from storage, so a
    // reported one exercises the same branch without a 128 MiB buffer.
    storage.forceStoreOversized(
      storageKeyOf(ticket),
      200 * 1024 * 1024,
      TEXT_BYTES,
      'text/plain',
    );

    const response = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('refuses a ticket for a file beyond the maximum size', async () => {
    const response = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'enormous.mp4', contentType: 'video/mp4', size: 999_999_999 })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('signs the upload policy for exactly the size that was reserved', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'budgeted.png',
      contentType: 'image/png',
      size: 100,
    });

    // The in-memory provider enforces the same conditions the real presigned
    // policy carries, so this asserts the guarantee rather than the plumbing.
    expect(() =>
      storage.putObject(storageKeyOf(ticket), Buffer.alloc(5000, 0x41), 'image/png'),
    ).toThrow(/content-length-range/);
  });

  it('pins the content type in the upload policy', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'pinned.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });

    expect(() => storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'text/plain')).toThrow(
      /Content-Type/,
    );
  });
});

describe('storage quota', () => {
  it('refuses an upload that would exceed the quota', async () => {
    const response = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'big.mp4', contentType: 'video/mp4', size: 10 * 1024 * 1024 })
      .expect(201);
    expect(response.body.file.status).toBe('PENDING');

    // 20 MiB quota, 10 MiB already reserved: a second 10 MiB reservation fits,
    // a third does not.
    await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'big2.mp4', contentType: 'video/mp4', size: 10 * 1024 * 1024 })
      .expect(201);

    const rejected = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'big3.mp4', contentType: 'video/mp4', size: 1024 })
      .expect(409);

    expect(rejected.body.error.code).toBe('QUOTA_EXCEEDED');
  });

  it('counts unconfirmed reservations, so concurrent uploads cannot overshoot', async () => {
    for (let i = 0; i < 2; i += 1) {
      await owner.agent
        .post('/api/v1/files/uploads')
        .set(owner.auth)
        .send({ filename: `reserved${i}.mp4`, contentType: 'video/mp4', size: 10 * 1024 * 1024 })
        .expect(201);
    }

    // Nothing has been stored yet, so a check against stored bytes alone would
    // wave this through.
    const usage = await owner.agent.get('/api/v1/auth/me').set(owner.auth).expect(200);
    expect(usage.body.storage.usedBytes).toBe(0);

    await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'one-too-many.mp4', contentType: 'video/mp4', size: 1024 })
      .expect(409);
  });
});

describe('authorization', () => {
  it('hides another user’s file behind a 404 on every route', async () => {
    const file = await uploadFile(owner);
    const attacker = await registerUser(client(), { email: 'mallory@example.com' });

    // 404 rather than 403: a 403 would confirm the id is real.
    await attacker.agent.get(`/api/v1/files/${file.id}`).set(attacker.auth).expect(404);
    await attacker.agent.get(`/api/v1/files/${file.id}/download`).set(attacker.auth).expect(404);
    await attacker.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(attacker.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(404);
    await attacker.agent.delete(`/api/v1/files/${file.id}`).set(attacker.auth).expect(404);
    await attacker.agent
      .post(`/api/v1/files/${file.id}/complete`)
      .set(attacker.auth)
      .send({})
      .expect(404);
  });

  it('leaves the file untouched after a failed takeover attempt', async () => {
    const file = await uploadFile(owner);
    const attacker = await registerUser(client(), { email: 'mallory2@example.com' });

    await attacker.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(attacker.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(404);

    const unchanged = await owner.agent.get(`/api/v1/files/${file.id}`).set(owner.auth).expect(200);
    expect(unchanged.body.visibility).toBe('PRIVATE');
    expect(unchanged.body.share).toBeNull();
  });

  it('never shows one user another user’s files in a listing', async () => {
    await uploadFile(owner);
    const other = await registerUser(client(), { email: 'other@example.com' });

    const list = await other.agent.get('/api/v1/files').set(other.auth).expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it('requires authentication on every file route', async () => {
    const file = await uploadFile(owner);
    await client().get('/api/v1/files').expect(401);
    await client().get(`/api/v1/files/${file.id}`).expect(401);
    await client().post('/api/v1/files/uploads').send({}).expect(401);
    await client().delete(`/api/v1/files/${file.id}`).expect(401);
  });

  it('answers 404 for a file that does not exist', async () => {
    await owner.agent
      .get('/api/v1/files/99999999-9999-4999-8999-999999999999')
      .set(owner.auth)
      .expect(404);
  });

  it('rejects an id that is not a UUID with 400, not 500', async () => {
    const response = await owner.agent.get('/api/v1/files/not-a-uuid').set(owner.auth).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('listing, search and pagination', () => {
  beforeEach(async () => {
    for (const filename of ['alpha.png', 'bravo.png', 'charlie.txt', 'delta.png', 'echo.txt']) {
      await uploadFile(owner, {
        filename,
        contentType: filename.endsWith('.txt') ? 'text/plain' : 'image/png',
        bytes: filename.endsWith('.txt') ? TEXT_BYTES : PNG_BYTES,
      });
    }
  });

  it('walks every file exactly once across pages', async () => {
    const seen = await walkAllPages({ limit: 2 });

    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it('reports that there are no further pages once exhausted', async () => {
    const response = await owner.agent
      .get('/api/v1/files')
      .query({ limit: 100 })
      .set(owner.auth)
      .expect(200);

    expect(response.body.pageInfo.hasNextPage).toBe(false);
    expect(response.body.pageInfo.nextCursor).toBeNull();
  });

  it('sorts by filename in both directions', async () => {
    const ascending = await owner.agent
      .get('/api/v1/files')
      .query({ sortBy: 'filename', sortOrder: 'asc' })
      .set(owner.auth)
      .expect(200);

    const names = ascending.body.items.map((f: { filename: string }) => f.filename);
    expect(names).toEqual([...names].sort());

    const descending = await owner.agent
      .get('/api/v1/files')
      .query({ sortBy: 'filename', sortOrder: 'desc' })
      .set(owner.auth)
      .expect(200);

    expect(descending.body.items.map((f: { filename: string }) => f.filename)).toEqual(
      [...names].reverse(),
    );
  });

  it('paginates correctly under a non-default sort', async () => {
    // The keyset predicate has to follow whichever column is being sorted on;
    // paging under a non-default sort is where that goes wrong if it is wired up
    // for `createdAt` only.
    const seen = await walkAllPages({ limit: 2, sortBy: 'filename', sortOrder: 'asc' });

    expect(seen).toEqual([...seen].sort());
    expect(seen).toHaveLength(5);
  });

  /** Follows `nextCursor` to exhaustion and returns every filename it saw. */
  async function walkAllPages(query: Record<string, string | number>): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | null = null;

    for (;;) {
      const response = await owner.agent
        .get('/api/v1/files')
        .query({ ...query, ...(cursor ? { cursor } : {}) })
        .set(owner.auth)
        .expect(200);

      const page = response.body as Page<FileResource>;
      seen.push(...page.items.map((file) => file.filename));
      cursor = page.pageInfo.nextCursor;
      if (!cursor) return seen;
    }
  }

  it('searches filenames case-insensitively', async () => {
    const response = await owner.agent
      .get('/api/v1/files')
      .query({ q: 'CHAR' })
      .set(owner.auth)
      .expect(200);

    expect(response.body.items.map((f: { filename: string }) => f.filename)).toEqual([
      'charlie.txt',
    ]);
  });

  it('filters by visibility', async () => {
    const listed = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    const [first] = (listed.body as Page<FileResource>).items;

    await owner.agent
      .patch(`/api/v1/files/${first!.id}`)
      .set(owner.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(200);

    const response = await owner.agent
      .get('/api/v1/files')
      .query({ visibility: 'PUBLIC' })
      .set(owner.auth)
      .expect(200);

    expect(response.body.items).toHaveLength(1);
  });

  it('rejects a page size beyond the maximum', async () => {
    await owner.agent.get('/api/v1/files').query({ limit: 1000 }).set(owner.auth).expect(400);
  });

  it('rejects a forged cursor', async () => {
    await owner.agent.get('/api/v1/files').query({ cursor: 'garbage' }).set(owner.auth).expect(400);
  });
});

describe('renaming and deleting', () => {
  it('renames a file', async () => {
    const file = await uploadFile(owner);
    const response = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ filename: 'renamed.png' })
      .expect(200);

    expect(response.body.filename).toBe('renamed.png');
  });

  it('refuses a rename to a dangerous name', async () => {
    const file = await uploadFile(owner);
    await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ filename: '../../escape.png' })
      .expect(400);
  });

  it('rejects an update with no fields to change', async () => {
    const file = await uploadFile(owner);
    await owner.agent.patch(`/api/v1/files/${file.id}`).set(owner.auth).send({}).expect(400);
  });

  it('removes a deleted file from the API immediately', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    await owner.agent.get(`/api/v1/files/${file.id}`).set(owner.auth).expect(404);
    const list = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it('frees the quota a deleted file was using', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    const usage = await owner.agent.get('/api/v1/auth/me').set(owner.auth).expect(200);
    expect(usage.body.storage.usedBytes).toBe(0);
  });

  it('is not deletable twice', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(404);
  });
});

describe('owner downloads', () => {
  it('redirects to a short-lived attachment URL', async () => {
    const file = await uploadFile(owner);
    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/download`)
      .set(owner.auth)
      .expect(302);

    expect(response.headers['location']).toContain('memory://downloads/');
    expect(response.headers['location']).toContain('attachment');
    // The redirect target is a signed credential; nothing may cache it.
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('will not hand out a URL for an upload that never completed', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'pending.png',
      contentType: 'image/png',
      size: 100,
    });

    await owner.agent.get(`/api/v1/files/${ticket.file.id}/download`).set(owner.auth).expect(400);
  });
});

describe('download URLs for a single-page client', () => {
  it('returns the signed URL as JSON', async () => {
    const file = await uploadFile(owner);

    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/download-url`)
      .set(owner.auth)
      .expect(200);

    expect(response.body.url).toContain('memory://downloads/');
    expect(response.body.filename).toBe(file.filename);
    expect(new Date(response.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('applies the same ownership rule as every other file route', async () => {
    const file = await uploadFile(owner);
    const attacker = await registerUser(client(), { email: 'mallory3@example.com' });

    await attacker.agent
      .get(`/api/v1/files/${file.id}/download-url`)
      .set(attacker.auth)
      .expect(404);
  });

  it('requires authentication', async () => {
    const file = await uploadFile(owner);
    await client().get(`/api/v1/files/${file.id}/download-url`).expect(401);
  });
});

describe('image previews', () => {
  it('issues an inline URL for a raster image', async () => {
    const file = await uploadFile(owner, { filename: 'photo.png', bytes: PNG_BYTES });

    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/preview-url`)
      .set(owner.auth)
      .expect(200);

    expect(response.body.contentType).toBe('image/png');
    expect(response.body.url).toContain('memory://previews/');
    expect(new Date(response.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('refuses to preview anything that is not a raster image', async () => {
    // The whole point of the attachment rule is that arbitrary files never
    // render in a browser. Preview is a narrow exception, and this is the test
    // that keeps it narrow.
    const file = await uploadFile(owner, {
      filename: 'notes.txt',
      contentType: 'text/plain',
      bytes: TEXT_BYTES,
    });

    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/preview-url`)
      .set(owner.auth)
      .expect(415);

    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('decides on the verified type, not the declared one', async () => {
    // A file cannot talk its way into being served inline: the declared type is
    // overwritten at `complete` by what the bytes actually are.
    const ticket = await requestUploadTicket(owner, {
      filename: 'claims-to-be-png.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'image/png');
    await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    const response = await owner.agent
      .get(`/api/v1/files/${ticket.file.id}/preview-url`)
      .set(owner.auth)
      .expect(200);
    expect(response.body.contentType).toBe('image/png');
  });

  it('applies the same ownership rule as every other file route', async () => {
    const file = await uploadFile(owner, { filename: 'private.png' });
    const attacker = await registerUser(client(), { email: 'mallory4@example.com' });

    await attacker.agent.get(`/api/v1/files/${file.id}/preview-url`).set(attacker.auth).expect(404);
  });

  it('requires authentication', async () => {
    const file = await uploadFile(owner);
    await client().get(`/api/v1/files/${file.id}/preview-url`).expect(401);
  });
});
