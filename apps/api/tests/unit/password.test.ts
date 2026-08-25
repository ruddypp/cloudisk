import { describe, expect, it } from 'vitest';
import { equaliseTiming, hashPassword, verifyPassword } from '../../src/modules/auth/password.js';

describe('password hashing', () => {
  it('verifies a correct password', async () => {
    const digest = await hashPassword('a-sufficiently-long-1');
    await expect(verifyPassword('a-sufficiently-long-1', digest)).resolves.toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const digest = await hashPassword('a-sufficiently-long-1');
    await expect(verifyPassword('a-sufficiently-long-2', digest)).resolves.toBe(false);
  });

  it('produces a different digest for the same password each time', async () => {
    // Distinct salts. Identical digests would mean two users sharing a password
    // are visibly identical in the database.
    const [first, second] = await Promise.all([
      hashPassword('a-sufficiently-long-1'),
      hashPassword('a-sufficiently-long-1'),
    ]);
    expect(first).not.toBe(second);
  });

  it('uses argon2id', async () => {
    expect(await hashPassword('a-sufficiently-long-1')).toMatch(/^\$argon2id\$/);
  });

  it('treats a corrupted digest as a wrong password rather than throwing', async () => {
    // A damaged row must fail closed. Throwing would surface as a 500 and reveal
    // that the account exists.
    await expect(verifyPassword('anything', 'not-a-valid-hash')).resolves.toBe(false);
  });

  it('spends comparable work when there is no user to verify against', async () => {
    const digest = await hashPassword('a-sufficiently-long-1');

    const realStart = process.hrtime.bigint();
    await verifyPassword('wrong-password-here', digest);
    const realCost = process.hrtime.bigint() - realStart;

    const dummyStart = process.hrtime.bigint();
    await equaliseTiming('wrong-password-here');
    const dummyCost = process.hrtime.bigint() - dummyStart;

    // A loose bound: the point is that the unknown-email path is not orders of
    // magnitude faster, which is what would make it a user-enumeration oracle.
    const ratio = Number(dummyCost) / Number(realCost);
    expect(ratio).toBeGreaterThan(0.2);
    expect(ratio).toBeLessThan(5);
  });
});
