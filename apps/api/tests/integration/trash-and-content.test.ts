import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { PNG_BYTES, registerUser, uploadFile, type TestUser } from '../helpers/fixtures.js';
import { MaintenanceWorker } from '../../src/jobs/maintenance.js';
import { prisma } from '../../src/lib/prisma.js';

/**
 * The trash, and opening a file.
 *
 * Delete has always been a soft delete in this schema. These cases are about
 * the promise that makes to a person: a deleted file is recoverable, its object
 * survives long enough to recover, and its links do not come back with it.
 */

let owner: TestUser;
let stranger: TestUser;

beforeEach(async () => {
  await resetDatabase();
  storage.reset();
  owner = await registerUser(client());
  stranger = await registerUser(client());
});

afterAll(closeDatabase);

describe('the trash', () => {
  it('holds a deleted file and puts it back', async () => {
    const file = await uploadFile(owner, { filename: 'notes.png' });
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    const listed = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(listed.body.items).toHaveLength(0);

    const trash = await owner.agent.get('/api/v1/files/trash').set(owner.auth).expect(200);
    expect(trash.body.items.map((entry: { filename: string }) => entry.filename)).toEqual([
      'notes.png',
    ]);

    await owner.agent.post(`/api/v1/files/${file.id}/restore`).set(owner.auth).expect(200);

    const back = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(back.body.items).toHaveLength(1);
  });

  it('keeps the object until the retention window has passed', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    await new MaintenanceWorker(prisma, storage).runOnce();

    // A sweep that removed the bytes immediately would make "restore" a button
    // that returns a row pointing at nothing.
    expect(storage.objectCount()).toBe(1);
    await owner.agent.post(`/api/v1/files/${file.id}/restore`).set(owner.auth).expect(200);
  });

  it('removes the object once the file has been in the trash long enough', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    await prisma.file.update({
      where: { id: file.id },
      data: { deletedAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000) },
    });
    await new MaintenanceWorker(prisma, storage).runOnce();

    expect(storage.objectCount()).toBe(0);
    await owner.agent.post(`/api/v1/files/${file.id}/restore`).set(owner.auth).expect(404);
  });

  it('empties one file for good on request', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    await owner.agent.delete(`/api/v1/files/${file.id}/purge`).set(owner.auth).expect(204);
    await new MaintenanceWorker(prisma, storage).runOnce();

    expect(storage.objectCount()).toBe(0);
    const trash = await owner.agent.get('/api/v1/files/trash').set(owner.auth).expect(200);
    expect(trash.body.items).toHaveLength(0);
  });

  it('does not bring a share link back with a restored file', async () => {
    const file = await uploadFile(owner);
    const share = await owner.agent
      .post(`/api/v1/files/${file.id}/shares`)
      .set(owner.auth)
      .send({ role: 'VIEW' })
      .expect(200);

    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await owner.agent.post(`/api/v1/files/${file.id}/restore`).set(owner.auth).expect(200);

    // Deleting revoked the link. Restoring returns the file, not the audience
    // it used to have — anything else would silently re-publish it.
    await client().get(`/api/v1/shares/${share.body.token}`).expect(404);
    const restored = await owner.agent.get(`/api/v1/files/${file.id}`).set(owner.auth).expect(200);
    expect(restored.body.share).toBeNull();
  });

  it('shows nobody else what is in it', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);

    const theirs = await stranger.agent.get('/api/v1/files/trash').set(stranger.auth).expect(200);
    expect(theirs.body.items).toHaveLength(0);

    await stranger.agent.post(`/api/v1/files/${file.id}/restore`).set(stranger.auth).expect(404);
    await stranger.agent.delete(`/api/v1/files/${file.id}/purge`).set(stranger.auth).expect(404);
  });

  it('restores to the top of the tree when the folder is gone too', async () => {
    const folder = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Old project', parentId: 'root' })
      .expect(201);

    const file = await uploadFile(owner, { folderId: folder.body.id });
    await owner.agent.delete(`/api/v1/folders/${folder.body.id}`).set(owner.auth).expect(204);

    const restored = await owner.agent
      .post(`/api/v1/files/${file.id}/restore`)
      .set(owner.auth)
      .expect(200);

    // Putting it back into a folder that is itself deleted would restore it to
    // somewhere it could not be seen.
    expect(restored.body.folderId).toBeNull();
  });
});

describe('opening a text file', () => {
  const TEXT = 'first line\nsecond line\n';

  async function uploadText(name = 'notes.txt') {
    return uploadFile(owner, {
      filename: name,
      contentType: 'text/plain',
      bytes: Buffer.from(TEXT, 'utf8'),
    });
  }

  it('returns the contents as text, not as a document', async () => {
    const file = await uploadText();

    const response = await owner.agent
      .get(`/api/v1/files/${file.id}/content`)
      .set(owner.auth)
      .expect(200);

    expect(response.body.content).toBe(TEXT);
    expect(response.body.truncated).toBe(false);
    // The client puts this into an element as text. Nothing here is ever handed
    // to a browser to interpret, which is what makes opening it safe.
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('saves an edit and updates the recorded size', async () => {
    const file = await uploadText();

    const saved = await owner.agent
      .put(`/api/v1/files/${file.id}/content`)
      .set(owner.auth)
      .send({ content: 'rewritten' })
      .expect(200);

    expect(saved.body.size).toBe('rewritten'.length);

    const reread = await owner.agent
      .get(`/api/v1/files/${file.id}/content`)
      .set(owner.auth)
      .expect(200);
    expect(reread.body.content).toBe('rewritten');
  });

  it('refuses to open or edit something that is not text', async () => {
    const image = await uploadFile(owner, { filename: 'photo.png', bytes: PNG_BYTES });

    await owner.agent.get(`/api/v1/files/${image.id}/content`).set(owner.auth).expect(415);
    await owner.agent
      .put(`/api/v1/files/${image.id}/content`)
      .set(owner.auth)
      .send({ content: 'not a png' })
      .expect(415);
  });

  it('refuses an edit that would take the account past its quota', async () => {
    const file = await uploadText();
    await prisma.user.update({ where: { id: owner.userId }, data: { quotaBytes: BigInt(40) } });

    const response = await owner.agent
      .put(`/api/v1/files/${file.id}/content`)
      .set(owner.auth)
      .send({ content: 'x'.repeat(500) })
      .expect(409);

    expect(response.body.error.code).toBe('QUOTA_EXCEEDED');
  });

  it('is nobody else’s to read or write', async () => {
    const file = await uploadText();

    await stranger.agent.get(`/api/v1/files/${file.id}/content`).set(stranger.auth).expect(404);
    await stranger.agent
      .put(`/api/v1/files/${file.id}/content`)
      .set(stranger.auth)
      .send({ content: 'mine now' })
      .expect(404);
  });
});

describe('what can be previewed', () => {
  it('offers an inline URL for a PDF', async () => {
    // A PDF is rendered by the browser's own viewer, in an iframe pointed at
    // the storage origin — never at the app's — so a PDF that does run script
    // finds no session there.
    const pdf = await uploadFile(owner, {
      filename: 'contract.pdf',
      contentType: 'application/pdf',
      bytes: Buffer.concat([Buffer.from('%PDF-1.4\n', 'utf8'), Buffer.alloc(200)]),
    });

    const response = await owner.agent
      .get(`/api/v1/files/${pdf.id}/preview-url`)
      .set(owner.auth)
      .expect(200);

    expect(response.body.contentType).toBe('application/pdf');
  });

  it('still refuses an archive', async () => {
    const archive = await uploadFile(owner, {
      filename: 'backup.zip',
      contentType: 'application/zip',
      bytes: Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), Buffer.alloc(200)]),
    });

    await owner.agent.get(`/api/v1/files/${archive.id}/preview-url`).set(owner.auth).expect(415);
  });
});
