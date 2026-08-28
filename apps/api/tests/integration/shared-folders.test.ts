import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { PNG_BYTES, registerUser, uploadFile, type TestUser } from '../helpers/fixtures.js';
import { prisma } from '../../src/lib/prisma.js';

/**
 * Sharing a folder with people who have no account.
 *
 * The theme of every case here is the boundary. A link is a capability, not an
 * identity: it says what may be touched, never who is touching it. So the tests
 * that matter most are the ones that hand a real, live token a real, live id
 * belonging to the same owner and expect the same answer as an id that never
 * existed.
 */

let owner: TestUser;
let stranger: TestUser;

/** A folder with one file in it, shared at the given role. */
async function shareFolder(role: 'VIEW' | 'EDIT') {
  const folder = await owner.agent
    .post('/api/v1/folders')
    .set(owner.auth)
    .send({ name: 'Handover', parentId: 'root' })
    .expect(201);

  const file = await uploadFile(owner, { filename: 'brief.png', folderId: folder.body.id });

  const share = await owner.agent
    .post(`/api/v1/folders/${folder.body.id}/shares`)
    .set(owner.auth)
    .send({ role })
    .expect(200);

  return { folderId: folder.body.id as string, fileId: file.id, token: share.body.token as string };
}

beforeEach(async () => {
  await resetDatabase();
  storage.reset();
  owner = await registerUser(client(), { displayName: 'Rudy' });
  stranger = await registerUser(client());
});

afterAll(closeDatabase);

describe('opening a shared folder', () => {
  it('shows what is inside it, to someone with no account', async () => {
    const { token } = await shareFolder('VIEW');

    const response = await client().get(`/api/v1/shares/${token}`).expect(200);

    expect(response.body.target).toBe('FOLDER');
    expect(response.body.name).toBe('Handover');
    expect(response.body.contents.files[0].filename).toBe('brief.png');
    expect(response.body.ownerDisplayName).toBe('Rudy');
  });

  it('states what the link permits rather than leaving it to be inferred', async () => {
    const viewer = await shareFolder('VIEW');
    const editor = await shareFolder('EDIT');

    const readOnly = await client().get(`/api/v1/shares/${viewer.token}`).expect(200);
    const writable = await client().get(`/api/v1/shares/${editor.token}`).expect(200);

    expect(readOnly.body.permissions.canUpload).toBe(false);
    expect(writable.body.permissions.canUpload).toBe(true);
    expect(writable.body.permissions.canDelete).toBe(true);
  });

  it('never names the owner beyond their display name', async () => {
    const { token } = await shareFolder('VIEW');
    const response = await client().get(`/api/v1/shares/${token}`).expect(200);

    const body = JSON.stringify(response.body);
    expect(body).not.toContain(owner.email);
    expect(body).not.toContain(owner.userId);
  });

  it('lets a recipient walk into a subfolder', async () => {
    const { folderId, token } = await shareFolder('VIEW');

    const child = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Attachments', parentId: folderId })
      .expect(201);

    const response = await client()
      .get(`/api/v1/shares/${token}?folderId=${child.body.id}`)
      .expect(200);

    expect(response.body.contents.folder.name).toBe('Attachments');
  });

  it('shows a path that stops at the shared folder', async () => {
    // Someone given a subfolder must not learn the names of the folders it
    // sits inside. That is the owner's filing, not part of what was shared.
    const outer = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Private client work', parentId: 'root' })
      .expect(201);

    const shared = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Handover', parentId: outer.body.id })
      .expect(201);

    const inner = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Attachments', parentId: shared.body.id })
      .expect(201);

    const share = await owner.agent
      .post(`/api/v1/folders/${shared.body.id}/shares`)
      .set(owner.auth)
      .send({ role: 'VIEW' })
      .expect(200);

    const response = await client()
      .get(`/api/v1/shares/${share.body.token}?folderId=${inner.body.id}`)
      .expect(200);

    expect(response.body.contents.path.map((crumb: { name: string }) => crumb.name)).toEqual([
      'Handover',
    ]);
    expect(JSON.stringify(response.body)).not.toContain('Private client work');
  });

  it('downloads a file from inside the folder', async () => {
    const { fileId, token } = await shareFolder('VIEW');

    const response = await client()
      .get(`/api/v1/shares/${token}/files/${fileId}/download`)
      .expect(302);

    expect(response.headers['location']).toContain('attachment');
  });
});

describe('the boundary a link draws', () => {
  it('refuses a file that belongs to the same owner but sits outside the folder', async () => {
    const { token } = await shareFolder('VIEW');
    // Elsewhere in the owner's account: a real id, a real file, and none of
    // this link's business.
    const elsewhere = await uploadFile(owner, { filename: 'salary.png' });

    await client().get(`/api/v1/shares/${token}/files/${elsewhere.id}/download`).expect(404);
  });

  it('refuses a folder outside the share, by id', async () => {
    const { token } = await shareFolder('VIEW');
    const sibling = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Not shared', parentId: 'root' })
      .expect(201);

    await client().get(`/api/v1/shares/${token}?folderId=${sibling.body.id}`).expect(404);
  });

  it('refuses another account entirely', async () => {
    const { token } = await shareFolder('EDIT');
    const theirs = await uploadFile(stranger, { filename: 'theirs.png' });

    await client().get(`/api/v1/shares/${token}/files/${theirs.id}/download`).expect(404);
    await client().delete(`/api/v1/shares/${token}/files/${theirs.id}`).expect(404);
  });

  it('stops working the moment the link is revoked', async () => {
    const { token } = await shareFolder('VIEW');
    const share = await prisma.share.findFirstOrThrow({ where: { token } });

    await owner.agent.delete(`/api/v1/users/me/shares/${share.id}`).set(owner.auth).expect(204);

    await client().get(`/api/v1/shares/${token}`).expect(404);
  });

  it('stops working when it expires', async () => {
    const { token } = await shareFolder('VIEW');
    await prisma.share.updateMany({
      where: { token },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    // Expired, revoked, and never-existed are one answer. Anything else would
    // let someone probe which tokens were once real.
    await client().get(`/api/v1/shares/${token}`).expect(404);
  });

  it('dies with the folder it points at', async () => {
    const { folderId, token } = await shareFolder('VIEW');
    await owner.agent.delete(`/api/v1/folders/${folderId}`).set(owner.auth).expect(204);

    await client().get(`/api/v1/shares/${token}`).expect(404);
  });
});

describe('a view-only link', () => {
  it('refuses every kind of write', async () => {
    const { fileId, folderId, token } = await shareFolder('VIEW');

    const upload = await client()
      .post(`/api/v1/shares/${token}/uploads`)
      .send({ filename: 'mine.png', contentType: 'image/png', size: 1024 })
      .expect(403);
    expect(upload.body.error.code).toBe('FORBIDDEN');

    await client().delete(`/api/v1/shares/${token}/files/${fileId}`).expect(403);
    await client()
      .patch(`/api/v1/shares/${token}/files/${fileId}`)
      .send({ filename: 'renamed.png' })
      .expect(403);
    await client().post(`/api/v1/shares/${token}/folders`).send({ name: 'Mine' }).expect(403);
    await client().delete(`/api/v1/shares/${token}/folders/${folderId}`).expect(403);
  });
});

describe('an editable link', () => {
  it('uploads into the shared folder, charged to the owner', async () => {
    const { folderId, token } = await shareFolder('EDIT');

    const ticket = await client()
      .post(`/api/v1/shares/${token}/uploads`)
      .send({ filename: 'from-outside.png', contentType: 'image/png', size: PNG_BYTES.byteLength })
      .expect(201);

    storage.putObject(ticket.body.upload.fields.key as string, PNG_BYTES, 'image/png');

    const completed = await client()
      .post(`/api/v1/shares/${token}/files/${ticket.body.file.id}/complete`)
      .send({})
      .expect(200);

    expect(completed.body.filename).toBe('from-outside.png');

    // The file is the owner's: in their folder, against their quota, theirs to
    // delete. An editor is spending someone else's allowance, which is what
    // makes revoking the link the owner's most important control.
    const stored = await prisma.file.findFirstOrThrow({
      where: { originalName: 'from-outside.png' },
    });
    expect(stored.ownerId).toBe(owner.userId);
    expect(stored.folderId).toBe(folderId);

    const usage = await owner.agent.get('/api/v1/auth/me').set(owner.auth).expect(200);
    expect(usage.body.storage.fileCount).toBe(2);
  });

  it('does not make an uploaded file publicly reachable on its own', async () => {
    const { token } = await shareFolder('EDIT');

    const ticket = await client()
      .post(`/api/v1/shares/${token}/uploads`)
      .send({ filename: 'note.png', contentType: 'image/png', size: PNG_BYTES.byteLength })
      .expect(201);
    storage.putObject(ticket.body.upload.fields.key as string, PNG_BYTES, 'image/png');
    await client()
      .post(`/api/v1/shares/${token}/files/${ticket.body.file.id}/complete`)
      .send({})
      .expect(200);

    // Its reachability is the folder link. Revoking that has to take it away,
    // which a file marked public in its own right would survive.
    const stored = await prisma.file.findFirstOrThrow({ where: { originalName: 'note.png' } });
    expect(stored.visibility).toBe('PRIVATE');
  });

  it('applies the same content inspection to an anonymous upload', async () => {
    const { token } = await shareFolder('EDIT');

    const ticket = await client()
      .post(`/api/v1/shares/${token}/uploads`)
      .send({ filename: 'trojan.png', contentType: 'image/png', size: 300 })
      .expect(201);

    // Declared as a PNG, actually a ZIP. A link relaxes who may upload, never
    // what may be uploaded.
    storage.forcePutObject(
      ticket.body.upload.fields.key as string,
      Buffer.concat([Buffer.from('PK\\x03\\x04', 'binary'), Buffer.alloc(200)]),
      'image/png',
    );

    const response = await client()
      .post(`/api/v1/shares/${token}/files/${ticket.body.file.id}/complete`)
      .send({})
      .expect(415);
    expect(response.body.error.code).toBe('FILE_TYPE_MISMATCH');
  });

  it('renames and deletes inside the folder', async () => {
    const { fileId, token } = await shareFolder('EDIT');

    const renamed = await client()
      .patch(`/api/v1/shares/${token}/files/${fileId}`)
      .send({ filename: 'renamed.png' })
      .expect(200);
    expect(renamed.body.filename).toBe('renamed.png');

    await client().delete(`/api/v1/shares/${token}/files/${fileId}`).expect(204);
    const remaining = await client().get(`/api/v1/shares/${token}`).expect(200);
    expect(remaining.body.contents.files).toHaveLength(0);
  });

  it('creates a subfolder but cannot touch the shared folder itself', async () => {
    const { folderId, token } = await shareFolder('EDIT');

    const created = await client()
      .post(`/api/v1/shares/${token}/folders`)
      .send({ name: 'Replies' })
      .expect(201);
    expect(created.body.name).toBe('Replies');

    // Someone handed a folder to work in should not be able to rename or
    // remove the thing they were given.
    await client()
      .patch(`/api/v1/shares/${token}/folders/${folderId}`)
      .send({ name: 'Taken over' })
      .expect(403);
    await client().delete(`/api/v1/shares/${token}/folders/${folderId}`).expect(403);
  });

  it('cannot change what a file is, only what it is called', async () => {
    const { fileId, token } = await shareFolder('EDIT');

    // Visibility is the owner's alone: an editor turning a file public would be
    // creating access the owner never granted.
    const response = await client()
      .patch(`/api/v1/shares/${token}/files/${fileId}`)
      .send({ visibility: 'PUBLIC' })
      .expect(403);

    expect(response.body.error.code).toBe('FORBIDDEN');
    const stored = await prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(stored.visibility).toBe('PRIVATE');
  });

  it('cannot create another link from the one it holds', async () => {
    const { fileId, token } = await shareFolder('EDIT');

    // There is no anonymous route that mints a share, and the owner's route
    // needs a session. Both halves are checked, because "there is no route" is
    // a property that a later refactor could quietly remove.
    await client().post(`/api/v1/shares/${token}/shares`).send({ role: 'EDIT' }).expect(404);
    await client().post(`/api/v1/files/${fileId}/shares`).send({ role: 'EDIT' }).expect(401);
  });
});

describe('an edit link to a single file', () => {
  it('renames and deletes that file, and nothing else', async () => {
    const file = await uploadFile(owner, { filename: 'contract.png' });
    const other = await uploadFile(owner, { filename: 'private.png' });

    const share = await owner.agent
      .post(`/api/v1/files/${file.id}/shares`)
      .set(owner.auth)
      .send({ role: 'EDIT' })
      .expect(200);
    const token = share.body.token as string;

    const view = await client().get(`/api/v1/shares/${token}`).expect(200);
    // A file link has nowhere to put anything, so it never claims otherwise.
    expect(view.body.permissions).toEqual({
      canDownload: true,
      canUpload: false,
      canRename: true,
      canDelete: true,
      canCreateFolder: false,
    });

    const renamed = await client()
      .patch(`/api/v1/shares/${token}/files/${file.id}`)
      .send({ filename: 'signed-contract.png' })
      .expect(200);
    expect(renamed.body.filename).toBe('signed-contract.png');

    // The boundary is that one file, stated as a collection of one.
    await client()
      .patch(`/api/v1/shares/${token}/files/${other.id}`)
      .send({ filename: 'taken.png' })
      .expect(404);
    await client().post(`/api/v1/shares/${token}/folders`).send({ name: 'Nope' }).expect(403);

    await client().delete(`/api/v1/shares/${token}/files/${file.id}`).expect(204);
    await client().get(`/api/v1/shares/${token}`).expect(404);
  });
});

describe('changing a link after it has been sent', () => {
  it('downgrades an editor to a viewer without changing the URL', async () => {
    const { fileId, token } = await shareFolder('EDIT');
    const share = await prisma.share.findFirstOrThrow({ where: { token } });

    await owner.agent
      .patch(`/api/v1/users/me/shares/${share.id}`)
      .set(owner.auth)
      .send({ role: 'VIEW' })
      .expect(200);

    // Same link, less power, which is the point of holding the role on the
    // share rather than in the token.
    const view = await client().get(`/api/v1/shares/${token}`).expect(200);
    expect(view.body.role).toBe('VIEW');
    await client().delete(`/api/v1/shares/${token}/files/${fileId}`).expect(403);
  });

  it('shares the same folder twice without minting a second live link', async () => {
    const { folderId, token } = await shareFolder('VIEW');

    const again = await owner.agent
      .post(`/api/v1/folders/${folderId}/shares`)
      .set(owner.auth)
      .send({ role: 'EDIT' })
      .expect(200);

    // Two live tokens for one folder is a state an owner cannot reason about:
    // revoking "the" link would leave the other one working.
    expect(again.body.token).toBe(token);
    const live = await prisma.share.count({ where: { folderId, revokedAt: null } });
    expect(live).toBe(1);
  });

  it('refuses to let one owner touch a link belonging to another', async () => {
    const { token } = await shareFolder('EDIT');
    const share = await prisma.share.findFirstOrThrow({ where: { token } });

    await stranger.agent
      .patch(`/api/v1/users/me/shares/${share.id}`)
      .set(stranger.auth)
      .send({ role: 'VIEW' })
      .expect(404);
    await stranger.agent
      .delete(`/api/v1/users/me/shares/${share.id}`)
      .set(stranger.auth)
      .expect(404);
  });
});
