import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';
import { registerUser, uploadFile, type TestUser } from '../helpers/fixtures.js';
import { MAX_FOLDER_DEPTH } from '@sfs/contracts';

/**
 * Folders — the part of "organize them in their personal dashboard" that lets
 * someone decide where a file lives.
 *
 * The rules worth testing are the ones that keep a tree a tree: a folder cannot
 * be moved inside itself or anything beneath it, and the tree cannot be nested
 * without bound. Both failures leave every row intact and perfectly valid, and
 * are only visible as folders that have quietly stopped being reachable.
 */

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client());
});

afterAll(closeDatabase);

async function makeFolder(user: TestUser, name: string, parentId?: string) {
  const response = await user.agent
    .post('/api/v1/folders')
    .set(user.auth)
    .send({ name, ...(parentId ? { parentId } : {}) })
    .expect(201);
  return response.body as { id: string; name: string; parentId: string | null };
}

describe('creating folders', () => {
  it('creates one at the top of the tree', async () => {
    const folder = await makeFolder(owner, 'Documents');

    expect(folder.name).toBe('Documents');
    expect(folder.parentId).toBeNull();
  });

  it('points at what it created', async () => {
    const response = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Documents' })
      .expect(201);

    expect(response.headers['location']).toBe(`/api/v1/folders/${response.body.id}`);
  });

  it('nests one inside another', async () => {
    const parent = await makeFolder(owner, 'Documents');
    const child = await makeFolder(owner, '2026', parent.id);

    expect(child.parentId).toBe(parent.id);
  });

  it('allows two folders with the same name in different places', async () => {
    // A filesystem would refuse this; a person filing "Invoices" under two
    // clients is doing something perfectly ordinary.
    const a = await makeFolder(owner, 'Client A');
    const b = await makeFolder(owner, 'Client B');

    await makeFolder(owner, 'Invoices', a.id);
    await makeFolder(owner, 'Invoices', b.id);
  });

  it.each(['', '   ', 'a/b', 'a\\b', '.', '..'])('refuses the name %j', async (name) => {
    await owner.agent.post('/api/v1/folders').set(owner.auth).send({ name }).expect(400);
  });

  it('trims a name rather than refusing it', async () => {
    const folder = await makeFolder(owner, '  Documents  ');
    expect(folder.name).toBe('Documents');
  });

  it('refuses a parent belonging to somebody else', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    const theirs = await makeFolder(stranger, 'Private');

    await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'Mine', parentId: theirs.id })
      .expect(404);
  });
});

describe('looking at a place in the tree', () => {
  it('lists the folders at the top and no breadcrumb', async () => {
    await makeFolder(owner, 'Documents');
    await makeFolder(owner, 'Photos');

    const response = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);

    expect(response.body.folder).toBeNull();
    expect(response.body.path).toEqual([]);
    expect(response.body.folders.map((f: { name: string }) => f.name)).toEqual([
      'Documents',
      'Photos',
    ]);
  });

  it('lists only direct children, not the whole subtree', async () => {
    const parent = await makeFolder(owner, 'Documents');
    const child = await makeFolder(owner, '2026', parent.id);
    await makeFolder(owner, 'Q1', child.id);

    const response = await owner.agent
      .get('/api/v1/folders')
      .query({ parentId: parent.id })
      .set(owner.auth)
      .expect(200);

    expect(response.body.folders).toHaveLength(1);
    expect(response.body.folders[0].name).toBe('2026');
  });

  it('gives a breadcrumb from the top down to the way in', async () => {
    const documents = await makeFolder(owner, 'Documents');
    const year = await makeFolder(owner, '2026', documents.id);
    const quarter = await makeFolder(owner, 'Q1', year.id);

    const response = await owner.agent
      .get('/api/v1/folders')
      .query({ parentId: quarter.id })
      .set(owner.auth)
      .expect(200);

    // Outermost first, and the folder you are in is not one of its own crumbs.
    expect(response.body.path.map((c: { name: string }) => c.name)).toEqual(['Documents', '2026']);
    expect(response.body.folder.name).toBe('Q1');
  });

  it('counts what is inside, so an empty folder can say so', async () => {
    const parent = await makeFolder(owner, 'Documents');
    await makeFolder(owner, '2026', parent.id);
    await uploadFile(owner, { filename: 'notes.png', folderId: parent.id });

    const response = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);
    expect(response.body.folders[0].itemCount).toBe(2);
  });

  it('treats the literal root the same as omitting it', async () => {
    await makeFolder(owner, 'Documents');

    const implicit = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);
    const explicit = await owner.agent
      .get('/api/v1/folders')
      .query({ parentId: 'root' })
      .set(owner.auth)
      .expect(200);

    expect(explicit.body).toEqual(implicit.body);
  });

  it('shows nothing of another user’s tree', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    await makeFolder(stranger, 'Theirs');
    await makeFolder(owner, 'Mine');

    const response = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);
    expect(response.body.folders.map((f: { name: string }) => f.name)).toEqual(['Mine']);
  });

  it('answers 404 for a folder that is not the caller’s', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    const theirs = await makeFolder(stranger, 'Theirs');

    await owner.agent
      .get('/api/v1/folders')
      .query({ parentId: theirs.id })
      .set(owner.auth)
      .expect(404);
  });
});

describe('moving a folder', () => {
  it('moves one under another', async () => {
    const documents = await makeFolder(owner, 'Documents');
    const loose = await makeFolder(owner, 'Invoices');

    const moved = await owner.agent
      .patch(`/api/v1/folders/${loose.id}`)
      .set(owner.auth)
      .send({ parentId: documents.id })
      .expect(200);

    expect(moved.body.parentId).toBe(documents.id);
  });

  it('lifts one back to the top', async () => {
    const documents = await makeFolder(owner, 'Documents');
    const nested = await makeFolder(owner, 'Invoices', documents.id);

    const moved = await owner.agent
      .patch(`/api/v1/folders/${nested.id}`)
      .set(owner.auth)
      .send({ parentId: 'root' })
      .expect(200);

    expect(moved.body.parentId).toBeNull();
  });

  it('refuses to move a folder inside itself', async () => {
    const folder = await makeFolder(owner, 'Documents');

    const response = await owner.agent
      .patch(`/api/v1/folders/${folder.id}`)
      .set(owner.auth)
      .send({ parentId: folder.id })
      .expect(409);

    expect(response.body.error.code).toBe('FOLDER_CYCLE');
  });

  it('refuses to move a folder inside its own descendant', async () => {
    /**
     * The failure this prevents: the branch would still exist, every row still
     * valid, but nothing above it would reach it — a loop floating free of the
     * top of the tree, invisible in every listing.
     */
    const documents = await makeFolder(owner, 'Documents');
    const year = await makeFolder(owner, '2026', documents.id);
    const quarter = await makeFolder(owner, 'Q1', year.id);

    const response = await owner.agent
      .patch(`/api/v1/folders/${documents.id}`)
      .set(owner.auth)
      .send({ parentId: quarter.id })
      .expect(409);

    expect(response.body.error.code).toBe('FOLDER_CYCLE');
  });

  it('leaves the tree untouched after a refused move', async () => {
    const documents = await makeFolder(owner, 'Documents');
    const year = await makeFolder(owner, '2026', documents.id);

    await owner.agent
      .patch(`/api/v1/folders/${documents.id}`)
      .set(owner.auth)
      .send({ parentId: year.id })
      .expect(409);

    const response = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);
    expect(response.body.folders.map((f: { name: string }) => f.name)).toEqual(['Documents']);
  });

  it('refuses a move into another user’s folder', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    const theirs = await makeFolder(stranger, 'Theirs');
    const mine = await makeFolder(owner, 'Mine');

    await owner.agent
      .patch(`/api/v1/folders/${mine.id}`)
      .set(owner.auth)
      .send({ parentId: theirs.id })
      .expect(404);
  });

  it('renames without moving', async () => {
    const folder = await makeFolder(owner, 'Documents');

    const renamed = await owner.agent
      .patch(`/api/v1/folders/${folder.id}`)
      .set(owner.auth)
      .send({ name: 'Paperwork' })
      .expect(200);

    expect(renamed.body.name).toBe('Paperwork');
    expect(renamed.body.parentId).toBeNull();
  });

  it('rejects an update with nothing in it', async () => {
    const folder = await makeFolder(owner, 'Documents');
    await owner.agent.patch(`/api/v1/folders/${folder.id}`).set(owner.auth).send({}).expect(400);
  });
});

describe('how deep the tree may go', () => {
  it('refuses to nest past the limit', async () => {
    let parentId: string | undefined;
    for (let level = 0; level < MAX_FOLDER_DEPTH; level += 1) {
      parentId = (await makeFolder(owner, `level-${level}`, parentId)).id;
    }

    const response = await owner.agent
      .post('/api/v1/folders')
      .set(owner.auth)
      .send({ name: 'one too many', parentId })
      .expect(400);

    expect(response.body.error.code).toBe('FOLDER_TOO_DEEP');
  });

  it('measures a moved branch by its deepest leaf, not by the folder alone', async () => {
    // A three-level branch moved under a deep parent takes its whole height
    // with it. Checking only the folder being moved would let the leaves land
    // past the limit.
    let deepId: string | undefined;
    for (let level = 0; level < MAX_FOLDER_DEPTH - 1; level += 1) {
      deepId = (await makeFolder(owner, `deep-${level}`, deepId)).id;
    }

    const branch = await makeFolder(owner, 'branch');
    const middle = await makeFolder(owner, 'middle', branch.id);
    await makeFolder(owner, 'leaf', middle.id);

    const response = await owner.agent
      .patch(`/api/v1/folders/${branch.id}`)
      .set(owner.auth)
      .send({ parentId: deepId })
      .expect(400);

    expect(response.body.error.code).toBe('FOLDER_TOO_DEEP');
  });
});

describe('deleting a folder', () => {
  it('takes everything beneath it', async () => {
    const documents = await makeFolder(owner, 'Documents');
    const year = await makeFolder(owner, '2026', documents.id);
    await uploadFile(owner, { filename: 'notes.png', folderId: year.id });

    await owner.agent.delete(`/api/v1/folders/${documents.id}`).set(owner.auth).expect(204);

    const folders = await owner.agent.get('/api/v1/folders').set(owner.auth).expect(200);
    expect(folders.body.folders).toEqual([]);

    const files = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(files.body.items).toEqual([]);
  });

  it('frees the quota the files inside were using', async () => {
    const folder = await makeFolder(owner, 'Documents');
    await uploadFile(owner, { filename: 'notes.png', folderId: folder.id });

    await owner.agent.delete(`/api/v1/folders/${folder.id}`).set(owner.auth).expect(204);

    const usage = await owner.agent.get('/api/v1/auth/me').set(owner.auth).expect(200);
    expect(usage.body.storage.usedBytes).toBe(0);
  });

  it('revokes the share links of everything inside', async () => {
    // Someone deleting a folder means the links too. Leaving them live would be
    // the most surprising possible outcome.
    const folder = await makeFolder(owner, 'Documents');
    const file = await uploadFile(owner, { filename: 'notes.png', folderId: folder.id });

    const shared = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(200);
    const token = shared.body.share.token;
    await client().get(`/api/v1/shares/${token}`).expect(200);

    await owner.agent.delete(`/api/v1/folders/${folder.id}`).set(owner.auth).expect(204);

    await client().get(`/api/v1/shares/${token}`).expect(404);
  });

  it('leaves files outside the folder alone', async () => {
    const folder = await makeFolder(owner, 'Documents');
    await uploadFile(owner, { filename: 'inside.png', folderId: folder.id });
    await uploadFile(owner, { filename: 'outside.png' });

    await owner.agent.delete(`/api/v1/folders/${folder.id}`).set(owner.auth).expect(204);

    const files = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(files.body.items.map((f: { filename: string }) => f.filename)).toEqual(['outside.png']);
  });

  it('refuses to delete another user’s folder', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    const theirs = await makeFolder(stranger, 'Theirs');

    await owner.agent.delete(`/api/v1/folders/${theirs.id}`).set(owner.auth).expect(404);
  });
});

describe('filing files into folders', () => {
  it('uploads straight into a folder', async () => {
    const folder = await makeFolder(owner, 'Documents');
    const file = await uploadFile(owner, { filename: 'notes.png', folderId: folder.id });

    expect(file.folderId).toBe(folder.id);
  });

  it('refuses to upload into another user’s folder', async () => {
    const stranger = await registerUser(client(), { email: 'stranger@example.com' });
    const theirs = await makeFolder(stranger, 'Theirs');

    await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({
        filename: 'notes.png',
        contentType: 'image/png',
        size: 100,
        folderId: theirs.id,
      })
      .expect(404);
  });

  it('moves an existing file into a folder and back out', async () => {
    const folder = await makeFolder(owner, 'Documents');
    const file = await uploadFile(owner, { filename: 'notes.png' });
    expect(file.folderId).toBeNull();

    const moved = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ folderId: folder.id })
      .expect(200);
    expect(moved.body.folderId).toBe(folder.id);

    const lifted = await owner.agent
      .patch(`/api/v1/files/${file.id}`)
      .set(owner.auth)
      .send({ folderId: 'root' })
      .expect(200);
    expect(lifted.body.folderId).toBeNull();
  });

  it('lists only the files in the folder asked for', async () => {
    const folder = await makeFolder(owner, 'Documents');
    await uploadFile(owner, { filename: 'inside.png', folderId: folder.id });
    await uploadFile(owner, { filename: 'outside.png' });

    const inFolder = await owner.agent
      .get('/api/v1/files')
      .query({ folderId: folder.id })
      .set(owner.auth)
      .expect(200);
    expect(inFolder.body.items.map((f: { filename: string }) => f.filename)).toEqual([
      'inside.png',
    ]);

    const atTop = await owner.agent
      .get('/api/v1/files')
      .query({ folderId: 'root' })
      .set(owner.auth)
      .expect(200);
    expect(atTop.body.items.map((f: { filename: string }) => f.filename)).toEqual(['outside.png']);
  });

  it('lists every folder when none is named', async () => {
    const folder = await makeFolder(owner, 'Documents');
    await uploadFile(owner, { filename: 'inside.png', folderId: folder.id });
    await uploadFile(owner, { filename: 'outside.png' });

    const all = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(all.body.items).toHaveLength(2);
  });

  it('searches across every folder, ignoring where you are standing', async () => {
    // Someone who has started typing a name has stopped caring where they filed
    // it. Scoping the search to the current folder would hide the answer.
    const folder = await makeFolder(owner, 'Documents');
    await uploadFile(owner, { filename: 'invoice.png', folderId: folder.id });

    const found = await owner.agent
      .get('/api/v1/files')
      .query({ folderId: 'root', q: 'invoice' })
      .set(owner.auth)
      .expect(200);

    expect(found.body.items).toHaveLength(1);
  });
});
