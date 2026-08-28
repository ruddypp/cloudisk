import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { prisma } from '../../src/lib/prisma.js';
import { registerUser, requestUploadTicket, storageKeyOf, type TestUser } from '../helpers/fixtures.js';

/**
 * The size the brief asks for, proven rather than assumed.
 *
 * "The application should support uploading files of at least 100 MB." Every
 * other test here works with a few kilobytes, which says nothing about that
 * requirement — a truncation, a 32-bit size column, or a quota calculation that
 * overflows would all pass a suite built on small fixtures.
 *
 * So this file moves a genuinely large object through the whole lifecycle. It
 * lives on its own because it is the only test that allocates anything
 * substantial, and that should be obvious to whoever runs the suite next.
 */

/** 100 MiB is 104,857,600 bytes — comfortably past the 100 MB asked for. */
const LARGE_SIZE = 100 * 1024 * 1024;

/** Real bytes, and text, so content inspection has something valid to read. */
function largeTextBuffer(size: number): Buffer {
  return Buffer.alloc(size, 0x61);
}

let owner: TestUser;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client(), { email: 'large-files@example.com' });

  // The default test quota is deliberately small so the quota tests can reach
  // it. This one account is given room for the file it is about to upload.
  await prisma.user.update({
    where: { id: owner.userId },
    data: { quotaBytes: BigInt(LARGE_SIZE * 4) },
  });
});

afterAll(closeDatabase);

describe('a file of at least 100 MB', () => {
  it('goes through reserve, transfer and verify intact', async () => {
    const bytes = largeTextBuffer(LARGE_SIZE);
    expect(bytes.byteLength).toBeGreaterThan(100_000_000);

    const ticket = await requestUploadTicket(owner, {
      filename: 'archive.txt',
      contentType: 'text/plain',
      size: bytes.byteLength,
    });

    // The signed policy is capped at the reserved size, so a 100 MiB file must
    // carry a 100 MiB allowance rather than the global maximum.
    expect(ticket.upload.maxSizeBytes).toBe(bytes.byteLength);

    storage.putObject(storageKeyOf(ticket), bytes, 'text/plain');

    const completed = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    expect(completed.body.status).toBe('READY');
    // Round-trips through a BigInt column and back to a JSON number without
    // losing anything.
    expect(completed.body.size).toBe(bytes.byteLength);
  });

  it('is counted against the quota at its full size', async () => {
    const bytes = largeTextBuffer(LARGE_SIZE);

    const ticket = await requestUploadTicket(owner, {
      filename: 'archive.txt',
      contentType: 'text/plain',
      size: bytes.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), bytes, 'text/plain');
    await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    const usage = await owner.agent.get('/api/v1/auth/me').set(owner.auth).expect(200);
    expect(usage.body.storage.usedBytes).toBe(bytes.byteLength);
    expect(usage.body.storage.fileCount).toBe(1);
  });

  it('appears in the listing with its size intact', async () => {
    const bytes = largeTextBuffer(LARGE_SIZE);

    const ticket = await requestUploadTicket(owner, {
      filename: 'archive.txt',
      contentType: 'text/plain',
      size: bytes.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), bytes, 'text/plain');
    await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    const listed = await owner.agent.get('/api/v1/files').set(owner.auth).expect(200);
    expect(listed.body.items[0].size).toBe(bytes.byteLength);
  });

  it('can be shared and downloaded like any other file', async () => {
    const bytes = largeTextBuffer(LARGE_SIZE);

    const ticket = await requestUploadTicket(owner, {
      filename: 'archive.txt',
      contentType: 'text/plain',
      size: bytes.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), bytes, 'text/plain');
    const completed = await owner.agent
      .post(`/api/v1/files/${ticket.file.id}/complete`)
      .set(owner.auth)
      .send({})
      .expect(200);

    const shared = await owner.agent
      .patch(`/api/v1/files/${completed.body.id}`)
      .set(owner.auth)
      .send({ visibility: 'PUBLIC' })
      .expect(200);

    const metadata = await client()
      .get(`/api/v1/shares/${shared.body.share.token}`)
      .expect(200);
    expect(metadata.body.file.size).toBe(bytes.byteLength);

    await client().get(`/api/v1/shares/${shared.body.share.token}/download`).expect(302);
  });

  it('is refused when it would not fit the quota', async () => {
    // The check has to hold at this scale too: a quota comparison that overflows
    // or is done in the wrong units would only show up on a large file.
    await prisma.user.update({
      where: { id: owner.userId },
      data: { quotaBytes: BigInt(LARGE_SIZE - 1) },
    });

    const response = await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'archive.txt', contentType: 'text/plain', size: LARGE_SIZE })
      .expect(409);

    expect(response.body.error.code).toBe('QUOTA_EXCEEDED');
  });
});
