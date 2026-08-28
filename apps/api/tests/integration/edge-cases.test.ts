import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { PNG_BYTES, registerUser, uploadFile, type TestUser } from '../helpers/fixtures.js';
import { prisma } from '../../src/lib/prisma.js';

/**
 * The edges: two files with one name, two deletes of one file, and storage
 * failing under a request rather than under the sweeper.
 *
 * None of these is exotic. Each is what happens on an ordinary day with more
 * than one tab open, and each is a place where a service can lose data or
 * answer 500 to something it should have handled.
 */

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  storage.reset();
  owner = await registerUser(client());
});

afterAll(closeDatabase);

describe('two files with the same name', () => {
  it('keeps both, because a name is display metadata and not an identity', async () => {
    const first = await uploadFile(owner, { filename: 'report.png' });
    const second = await uploadFile(owner, { filename: 'report.png' });

    expect(second.id).not.toBe(first.id);

    const listed = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(listed.body.items).toHaveLength(2);

    // Distinct objects behind them: the storage key is server-generated, so
    // the second upload cannot overwrite the first no matter what it is called.
    const rows = await prisma.file.findMany({ where: { ownerId: owner.userId } });
    expect(new Set(rows.map((row) => row.storageKey)).size).toBe(2);
  });

  it('lets a rename collide with an existing name', async () => {
    await uploadFile(owner, { filename: 'notes.png' });
    const other = await uploadFile(owner, { filename: 'draft.png' });

    // Refusing this would be enforcing a uniqueness rule the storage layer does
    // not need and the user did not ask for. Folders in this product are for
    // organising, not for namespacing.
    await owner.agent
      .patch(`/api/v1/files/${other.id}`)
      .set(owner.auth)
      .send({ filename: 'notes.png' })
      .expect(200);
  });
});

describe('deleting the same file twice', () => {
  it('answers 404 the second time rather than failing', async () => {
    const file = await uploadFile(owner);

    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    // Two tabs, two clicks. The second is not an error worth a 500: the row is
    // already gone from the user's view, which is what they asked for.
    const second = await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(404);
    expect(second.body.error.code).toBe('FILE_NOT_FOUND');
  });

  it('survives two deletes racing each other', async () => {
    const file = await uploadFile(owner);

    const [a, b] = await Promise.all([
      owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth),
      owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth),
    ]);

    // Exactly one wins; the loser is told the file is not there. Neither is a
    // server error, and the row is soft-deleted once rather than twice.
    expect([a.status, b.status].sort()).toEqual([204, 404]);

    const row = await prisma.file.findUniqueOrThrow({ where: { id: file.id } });
    expect(row.deletedAt).not.toBeNull();
  });

  it('refuses to restore a file that was already emptied from the trash', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await owner.agent.delete(`/api/v1/files/${file.id}/purge`).set(owner.auth).expect(204);

    await prisma.file.update({ where: { id: file.id }, data: { purgedAt: new Date() } });
    await owner.agent.post(`/api/v1/files/${file.id}/restore`).set(owner.auth).expect(404);
  });
});

describe('storage failing under a request', () => {
  it('answers 503 rather than 500 when the object cannot be inspected', async () => {
    const ticket = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'photo.png', contentType: 'image/png', size: PNG_BYTES.byteLength })
      .expect(201);

    storage.putObject(ticket.body.upload.fields.key as string, PNG_BYTES, 'image/png');
    storage.failNextStat(new Error('storage is down'));

    const response = await owner.agent
      .post(`/api/v1/files/${ticket.body.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(503);

    // 503 says "try again", 500 says "we are broken". A client that cannot tell
    // them apart retries the wrong things.
    expect(response.body.error.code).toBe('STORAGE_UNAVAILABLE');

    // The reservation is still pending, so the retry has something to complete
    // and the maintenance worker will reap it if the retry never comes.
    const row = await prisma.file.findUniqueOrThrow({ where: { id: ticket.body.file.id } });
    expect(row.status).toBe('PENDING');
  });

  it('answers 503 when a download URL cannot be signed', async () => {
    const file = await uploadFile(owner);
    storage.failNextDownloadUrl(new Error('storage is down'));

    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/download-url`)
      .set(owner.auth)
      .expect(503);

    expect(response.body.error.code).toBe('STORAGE_UNAVAILABLE');
  });
});
