import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';
import { prisma } from '../../src/lib/prisma.js';
import {
  MP4_BYTES,
  TEXT_BYTES,
  registerUser,
  uploadFile,
  type TestUser,
} from '../helpers/fixtures.js';
import type { FileResource } from '@sfs/contracts';

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client(), { displayName: 'Rudy' });
});

afterAll(closeDatabase);

async function publish(file: FileResource): Promise<FileResource> {
  const response = await owner.agent
    .patch(`/api/v1/files/${file.id}`)
    .set(owner.auth)
    .send({ visibility: 'PUBLIC' })
    .expect(200);
  return response.body as FileResource;
}

describe('publishing a file', () => {
  it('issues a share link', async () => {
    const published = await publish(await uploadFile(owner));

    expect(published.visibility).toBe('PUBLIC');
    expect(published.share).not.toBeNull();
    expect(published.share!.url).toBe(`http://localhost:3000/s/${published.share!.token}`);
    // The API link is relative and points at the plural collection.
    expect(published.links.share?.href).toBe(`/api/v1/shares/${published.share!.token}`);
  });

  it('uses a high-entropy token rather than a guessable identifier', async () => {
    const published = await publish(await uploadFile(owner));

    // 256 bits, base64url. A sequential id here would make every public file on
    // the service enumerable.
    expect(published.share!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(published.share!.token).not.toContain(published.id);
  });

  it('gives different files different tokens', async () => {
    const first = await publish(await uploadFile(owner, { filename: 'one.png' }));
    const second = await publish(await uploadFile(owner, { filename: 'two.png' }));

    expect(first.share!.token).not.toBe(second.share!.token);
  });

  it('keeps the same token when a public file is updated for other reasons', async () => {
    const published = await publish(await uploadFile(owner));

    const renamed = await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ filename: 'renamed.png' })
      .expect(200);

    // A rename must not silently break links the owner already sent to people.
    expect(renamed.body.share.token).toBe(published.share!.token);
  });
});

describe('anonymous access to a shared file', () => {
  it('serves metadata without any authentication', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    const response = await client().get(`/api/v1/shares/${published.share!.token}`).expect(200);

    // One shape answers both kinds of link, discriminated by `target`.
    expect(response.body.target).toBe('FILE');
    expect(response.body.file.filename).toBe('holiday.png');
    expect(response.body.name).toBe('holiday.png');
    expect(response.body.ownerDisplayName).toBe('Rudy');
    // A plain public link is read-only, and says so rather than leaving the
    // client to infer it from the role.
    expect(response.body.role).toBe('VIEW');
    expect(response.body.permissions).toEqual({
      canDownload: true,
      canUpload: false,
      canRename: false,
      canDelete: false,
      canCreateFolder: false,
    });
  });

  it('discloses nothing about the owner or the file beyond what is needed', async () => {
    const published = await publish(await uploadFile(owner));
    const response = await client().get(`/api/v1/shares/${published.share!.token}`).expect(200);

    expect(Object.keys(response.body).sort()).toEqual([
      'expiresAt',
      'file',
      'links',
      'name',
      'ownerDisplayName',
      'permissions',
      'role',
      'target',
    ]);
    expect(Object.keys(response.body.file).sort()).toEqual([
      'contentType',
      'createdAt',
      'filename',
      'folderId',
      'id',
      'links',
      'size',
      'updatedAt',
    ]);

    const body = JSON.stringify(response.body);
    expect(body).not.toContain(owner.email);
    expect(body).not.toContain(owner.userId);
  });

  it('redirects a download to an attachment URL', async () => {
    const published = await publish(await uploadFile(owner));

    const response = await client()
      .get(`/api/v1/shares/${published.share!.token}/download`)
      .expect(302);

    expect(response.headers['location']).toContain('attachment');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('asks search engines not to index shared files', async () => {
    const published = await publish(await uploadFile(owner));
    const response = await client().get(`/api/v1/shares/${published.share!.token}`).expect(200);

    // Share links get pasted into chat apps and crawled from there.
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});

describe('revoking a share link', () => {
  it('kills the link when the file is made private again', async () => {
    const published = await publish(await uploadFile(owner));
    const token = published.share!.token;

    await client().get(`/api/v1/shares/${token}`).expect(200);

    const madePrivate = await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ visibility: 'PRIVATE' })
      .expect(200);

    expect(madePrivate.body.share).toBeNull();
    await client().get(`/api/v1/shares/${token}`).expect(404);
    await client().get(`/api/v1/shares/${token}/download`).expect(404);
  });

  it('does not resurrect an old link when the file is published again', async () => {
    const published = await publish(await uploadFile(owner));
    const original = published.share!.token;

    await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ visibility: 'PRIVATE' })
      .expect(200);

    const republished = await publish(published);

    // The token is destroyed on going private, so republishing mints a new one.
    // Anyone holding the old link stays locked out.
    expect(republished.share!.token).not.toBe(original);
    await client().get(`/api/v1/shares/${original}`).expect(404);
    await client().get(`/api/v1/shares/${republished.share!.token}`).expect(200);
  });

  it('rotates the token on request while the file stays public', async () => {
    const published = await publish(await uploadFile(owner));
    const original = published.share!.token;

    const rotated = await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ rotateShareToken: true })
      .expect(200);

    expect(rotated.body.share.token).not.toBe(original);
    await client().get(`/api/v1/shares/${original}`).expect(404);
    await client().get(`/api/v1/shares/${rotated.body.share.token}`).expect(200);
  });

  it('kills the link when the file is deleted', async () => {
    const published = await publish(await uploadFile(owner));
    const token = published.share!.token;

    await owner.agent.delete(`/api/v1/files/${published.id}`).set(owner.auth).expect(204);
    await client().get(`/api/v1/shares/${token}`).expect(404);
  });
});

describe('share tokens that do not resolve', () => {
  it('answers 404 for a well-formed token that was never issued', async () => {
    await client()
      .get(`/api/v1/shares/${'a'.repeat(43)}`)
      .expect(404);
  });

  it('rejects a malformed token as a validation error', async () => {
    const response = await client().get('/api/v1/shares/too-short').expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('gives the same answer for a private file and a token that never existed', async () => {
    // Anything more specific would let someone confirm that a link used to work,
    // and infer when its owner retracted it.
    const published = await publish(await uploadFile(owner));
    const token = published.share!.token;
    await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ visibility: 'PRIVATE' })
      .expect(200);

    const revoked = await client().get(`/api/v1/shares/${token}`).expect(404);
    const neverExisted = await client()
      .get(`/api/v1/shares/${'b'.repeat(43)}`)
      .expect(404);

    expect(revoked.body.error.code).toBe(neverExisted.body.error.code);
    expect(revoked.body.error.message).toBe(neverExisted.body.error.message);
  });

  it('does not expose an in-flight upload through a share link', async () => {
    // A file only becomes shareable once its contents have been inspected.
    const ticket = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({
        filename: 'pending.png',
        contentType: 'image/png',
        size: 100,
        visibility: 'PUBLIC',
      })
      .expect(201);

    expect(ticket.body.file.share).toBeNull();
  });
});

describe('previews on a share page', () => {
  it('redirects to an inline URL for a shared image', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    const response = await client()
      .get(`/api/v1/shares/${published.share!.token}/preview`)
      .expect(302);

    expect(response.headers['location']).toContain('memory://previews/');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('plays a shared video, rather than refusing it as a non-image', async () => {
    const published = await publish(
      await uploadFile(owner, {
        filename: 'demo.mp4',
        contentType: 'video/mp4',
        bytes: MP4_BYTES,
      }),
    );

    /*
      The recipient of a link has no other way to watch the file. This route
      once allowed images only, so a shared video answered 404 here while the
      same video played for its owner — the feature worked everywhere except
      the place it was shared to.
    */
    const response = await client()
      .get(`/api/v1/shares/${published.share!.token}/preview`)
      .expect(302);

    expect(response.headers['location']).toContain('memory://previews/');
  });

  it('has no preview for a file that is not media a browser can decode', async () => {
    const published = await publish(
      await uploadFile(owner, {
        filename: 'notes.txt',
        contentType: 'text/plain',
        bytes: TEXT_BYTES,
      }),
    );

    await client().get(`/api/v1/shares/${published.share!.token}/preview`).expect(404);
  });

  it('stops previewing once the link is revoked', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));
    const token = published.share!.token;

    await owner.agent
      .patch(`/api/v1/files/${published.id}`)
      .set(owner.auth)
      .send({ visibility: 'PRIVATE' })
      .expect(200);

    await client().get(`/api/v1/shares/${token}/preview`).expect(404);
  });
});

describe('reporting a shared file', () => {
  it('accepts a report from someone with the link', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    const response = await client()
      .post(`/api/v1/shares/${published.share!.token}/reports`)
      .send({ reason: 'COPYRIGHT', contactEmail: 'owner@rightsholder.example' })
      .expect(201);

    expect(response.body.reference).toEqual(expect.any(String));
    expect(new Date(response.body.receivedAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('stores the report against the file', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    await client()
      .post(`/api/v1/shares/${published.share!.token}/reports`)
      .send({ reason: 'ILLEGAL', details: 'This is not theirs to share.' })
      .expect(201);

    const stored = await prisma.abuseReport.findMany({ where: { fileId: published.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.reason).toBe('ILLEGAL');
    expect(stored[0]?.details).toBe('This is not theirs to share.');
    expect(stored[0]?.reviewedAt).toBeNull();
  });

  it('answers the same way for a link that resolves and one that does not', async () => {
    // Otherwise this unauthenticated endpoint becomes a way to test whether a
    // token is live.
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    const real = await client()
      .post(`/api/v1/shares/${published.share!.token}/reports`)
      .send({ reason: 'OTHER' })
      .expect(201);

    const fake = await client()
      .post(`/api/v1/shares/${'z'.repeat(43)}/reports`)
      .send({ reason: 'OTHER' })
      .expect(201);

    expect(Object.keys(real.body).sort()).toEqual(Object.keys(fake.body).sort());
    expect(await prisma.abuseReport.count()).toBe(1);
  });

  it('rejects a reason outside the fixed list', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));

    await client()
      .post(`/api/v1/shares/${published.share!.token}/reports`)
      .send({ reason: 'BECAUSE_I_SAID_SO' })
      .expect(400);
  });

  it('advertises the report route on the public representation', async () => {
    const published = await publish(await uploadFile(owner, { filename: 'holiday.png' }));
    const response = await client().get(`/api/v1/shares/${published.share!.token}`).expect(200);

    expect(response.body.links.report).toEqual({
      href: `/api/v1/shares/${published.share!.token}/reports`,
      method: 'POST',
    });
  });
});
