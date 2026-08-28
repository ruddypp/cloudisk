import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { client, closeDatabase, resetDatabase, storage } from '../helpers/harness.js';
import { prisma } from '../../src/lib/prisma.js';
import { MaintenanceWorker } from '../../src/jobs/maintenance.js';
import {
  PNG_BYTES,
  registerUser,
  requestUploadTicket,
  storageKeyOf,
  uploadFile,
  type TestUser,
} from '../helpers/fixtures.js';

let owner: TestUser;
let worker: MaintenanceWorker;

beforeEach(async () => {
  await resetDatabase();
  owner = await registerUser(client());
  worker = new MaintenanceWorker(prisma, storage);
});

afterAll(closeDatabase);

describe('reaping abandoned uploads', () => {
  it('deletes the object and frees the reservation once the window closes', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'abandoned.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });
    const key = storageKeyOf(ticket);
    storage.putObject(key, PNG_BYTES, 'image/png');

    // Move the deadline into the past rather than waiting for it.
    await prisma.file.update({
      where: { id: ticket.file.id },
      data: { uploadExpiresAt: new Date(Date.now() - 60_000) },
    });

    const result = await worker.runOnce();

    expect(result.abandoned).toBe(1);
    expect(storage.hasObject(key)).toBe(false);
  });

  it('leaves a reservation that is still within its window alone', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'in-flight.png',
      contentType: 'image/png',
      size: PNG_BYTES.byteLength,
    });
    storage.putObject(storageKeyOf(ticket), PNG_BYTES, 'image/png');

    const result = await worker.runOnce();

    expect(result.abandoned).toBe(0);
    expect(storage.hasObject(storageKeyOf(ticket))).toBe(true);
  });

  it('releases the quota an abandoned reservation was holding', async () => {
    const ticket = await requestUploadTicket(owner, {
      filename: 'abandoned.mp4',
      contentType: 'video/mp4',
      size: 10 * 1024 * 1024,
    });
    await prisma.file.update({
      where: { id: ticket.file.id },
      data: { uploadExpiresAt: new Date(Date.now() - 60_000) },
    });

    await worker.runOnce();

    // The 10 MiB the abandoned reservation held is available again.
    await owner.agent
      .post('/api/v1/files/uploads')
      .set(owner.auth)
      .send({ filename: 'next.mp4', contentType: 'video/mp4', size: 10 * 1024 * 1024 })
      .expect(201);
  });
});

/**
 * Ages a deletion past the retention window.
 *
 * Deleting now puts a file in the trash, and the sweep leaves it alone until it
 * has been there long enough to be past recovering. Every purge case therefore
 * has to say how much time it means to have passed, rather than relying on a
 * sweep that used to remove things the moment they were deleted.
 */
async function ageOutOfTrash(fileId: string): Promise<void> {
  await prisma.file.update({
    where: { id: fileId },
    data: { deletedAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000) },
  });
}

describe('purging deleted files', () => {
  it('removes the stored object after the row is soft-deleted', async () => {
    const file = await uploadFile(owner);
    const key = (await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).storageKey;

    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    // Deletion is instant for the user; the object stays until the file has
    // been in the trash long enough to be past recovering.
    expect(storage.hasObject(key)).toBe(true);
    expect((await worker.runOnce()).purged).toBe(0);

    await ageOutOfTrash(file.id);
    const result = await worker.runOnce();

    expect(result.purged).toBe(1);
    expect(storage.hasObject(key)).toBe(false);
  });

  it('does not purge the same file twice', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await ageOutOfTrash(file.id);

    await worker.runOnce();
    const second = await worker.runOnce();

    expect(second.purged).toBe(0);
  });

  it('preserves the reason a file left, rather than overwriting it', async () => {
    const file = await uploadFile(owner);
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await ageOutOfTrash(file.id);
    await worker.runOnce();

    const row = await prisma.file.findUniqueOrThrow({ where: { id: file.id } });
    expect(row.purgedAt).not.toBeNull();
    // Deleted by its owner — not FAILED, which would mean the upload was rejected.
    expect(row.status).toBe('READY');
  });

  it('leaves live files untouched', async () => {
    const file = await uploadFile(owner);
    const key = (await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).storageKey;

    await worker.runOnce();

    expect(storage.hasObject(key)).toBe(true);
    await owner.agent.get(`/api/v1/files/${file.id}`).set(owner.auth).expect(200);
  });
});

describe('expiring sessions', () => {
  it('deletes refresh tokens that are past their expiry', async () => {
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const result = await worker.runOnce();

    expect(result.sessions).toBeGreaterThan(0);
    expect(await prisma.session.count()).toBe(0);
  });

  it('keeps live sessions', async () => {
    const before = await prisma.session.count();
    await worker.runOnce();
    expect(await prisma.session.count()).toBe(before);
  });
});

describe('resilience', () => {
  it('reports nothing to do on an idle system', async () => {
    await expect(worker.runOnce()).resolves.toEqual({ abandoned: 0, purged: 0, sessions: 0 });
  });

  it('survives storage being unavailable and retries on the next sweep', async () => {
    const file = await uploadFile(owner);
    const key = (await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).storageKey;
    await owner.agent.delete(`/api/v1/files/${file.id}`).set(owner.auth).expect(204);
    await ageOutOfTrash(file.id);

    const failing = new MaintenanceWorker(prisma, {
      ...storage,
      deleteObject: () => Promise.reject(new Error('storage is down')),
    } as unknown as typeof storage);

    // The sweep completes; the object simply is not gone yet.
    await failing.runOnce();
    expect(storage.hasObject(key)).toBe(true);

    await worker.runOnce();
    expect(storage.hasObject(key)).toBe(false);
  });
});
