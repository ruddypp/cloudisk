import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { client, closeDatabase, resetDatabase } from '../helpers/harness.js';
import { credentialAttemptKey } from '../../src/middleware/rate-limit.js';

/**
 * The limits that make brute force and download amplification expensive.
 *
 * Limiters are switched off for the rest of the suite — a counter shared across
 * every test makes unrelated cases fail depending on what ran before them. This
 * file turns them on for its own duration, because a limit nothing exercises is
 * a limit nobody knows is wired up.
 */

beforeAll(() => {
  process.env['SFS_EXERCISE_RATE_LIMITS'] = 'true';
});

afterAll(() => {
  delete process.env['SFS_EXERCISE_RATE_LIMITS'];
  return closeDatabase();
});

beforeEach(resetDatabase);

/** A request as the limiter sees it: an address and whatever body arrived. */
function attempt(ip: string, body: unknown): Request {
  return { ip, body } as Request;
}

describe('how a credential attempt is counted', () => {
  it('counts by address and by the account named together', () => {
    expect(credentialAttemptKey(attempt('1.2.3.4', { email: 'a@example.com' }))).toBe(
      '1.2.3.4:a@example.com',
    );
  });

  it('separates two accounts attacked from one address', () => {
    // Keyed by address alone, an attacker could exhaust the budget for every
    // user who shares an office network.
    const first = credentialAttemptKey(attempt('1.2.3.4', { email: 'a@example.com' }));
    const second = credentialAttemptKey(attempt('1.2.3.4', { email: 'b@example.com' }));
    expect(first).not.toBe(second);
  });

  it('separates one account attacked from two addresses', () => {
    // Keyed by account alone, a rotating pool of addresses would still grind a
    // single account down.
    const first = credentialAttemptKey(attempt('1.2.3.4', { email: 'a@example.com' }));
    const second = credentialAttemptKey(attempt('5.6.7.8', { email: 'a@example.com' }));
    expect(first).not.toBe(second);
  });

  it('treats the same address in different cases as one account', () => {
    expect(credentialAttemptKey(attempt('1.2.3.4', { email: 'A@Example.com' }))).toBe(
      credentialAttemptKey(attempt('1.2.3.4', { email: 'a@example.com' })),
    );
  });

  it('copes with a request that carries no usable body', () => {
    expect(credentialAttemptKey(attempt('1.2.3.4', undefined))).toContain('anonymous');
    expect(credentialAttemptKey(attempt('1.2.3.4', { email: 42 }))).toContain('anonymous');
  });
});

describe('the limit on credential attempts', () => {
  it('answers 429 once the budget for an account is spent', async () => {
    const agent = client();
    const credentials = { email: 'target@example.com', password: 'wrong-password-here' };

    let sawLimit = false;
    for (let attemptNumber = 0; attemptNumber < 14; attemptNumber += 1) {
      const response = await agent.post('/api/v1/auth/login').send(credentials);
      if (response.status === 429) {
        expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
        sawLimit = true;
        break;
      }
      expect(response.status).toBe(401);
    }

    expect(sawLimit).toBe(true);
  });

  it('says how long to wait rather than only refusing', async () => {
    const agent = client();
    const credentials = { email: 'another@example.com', password: 'wrong-password-here' };

    let limited: { headers: Record<string, string> } | null = null;
    for (let attemptNumber = 0; attemptNumber < 14 && !limited; attemptNumber += 1) {
      const response = await agent.post('/api/v1/auth/login').send(credentials);
      if (response.status === 429) limited = response as never;
    }

    expect(limited).not.toBeNull();
    // draft-7 headers, so a client can back off instead of hammering.
    expect(limited!.headers['ratelimit']).toBeDefined();
  });

  it('leaves a different account alone', async () => {
    const agent = client();

    for (let attemptNumber = 0; attemptNumber < 12; attemptNumber += 1) {
      await agent
        .post('/api/v1/auth/login')
        .send({ email: 'victim@example.com', password: 'wrong-password-here' });
    }

    // The budget for one account being spent must not lock out another.
    const other = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'bystander@example.com', password: 'wrong-password-here' });

    expect(other.status).toBe(401);
  });
});
