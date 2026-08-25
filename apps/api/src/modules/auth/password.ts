import { hash, verify, type Algorithm } from '@node-rs/argon2';

/**
 * Argon2id, with the parameters OWASP currently recommends as a baseline
 * (m=19456 KiB, t=2, p=1).
 *
 * Argon2id rather than bcrypt because it is memory-hard: bcrypt's cost is CPU
 * time only, which modern GPU and ASIC hardware parallelises cheaply. Argon2id
 * forces an attacker to pay for memory per guess, which does not parallelise the
 * same way. It also has no 72-byte input ceiling, so long passphrases are not
 * silently truncated.
 */
/**
 * `Algorithm` is an ambient `const enum`, which cannot be read as a value under
 * `verbatimModuleSyntax`. Argon2id is member 2 and is also the library default;
 * it is pinned explicitly so a future change to that default cannot quietly
 * weaken password hashing.
 */
const ARGON2ID = 2 as Algorithm;

const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * A precomputed hash of a value nobody can log in with.
 *
 * Verifying against it when an email does not exist makes a login attempt for
 * an unknown account cost the same as one for a known account. Without it,
 * response time alone tells an attacker which emails are registered.
 */
let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hash('argon2id-timing-equaliser-not-a-real-password', ARGON2_OPTIONS);
  return dummyHashPromise;
}

export async function hashPassword(plaintext: string): Promise<string> {
  return hash(plaintext, ARGON2_OPTIONS);
}

export async function verifyPassword(plaintext: string, digest: string): Promise<boolean> {
  try {
    return await verify(digest, plaintext, ARGON2_OPTIONS);
  } catch {
    // A malformed or truncated stored hash must read as "wrong password", never
    // as a 500 that reveals the account exists but its record is damaged.
    return false;
  }
}

/** Burns an equivalent amount of work when there is no user to verify against. */
export async function equaliseTiming(plaintext: string): Promise<void> {
  const digest = await getDummyHash();
  await verifyPassword(plaintext, digest);
}
