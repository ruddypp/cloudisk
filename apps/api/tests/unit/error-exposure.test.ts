import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, type ApiErrorBody } from '@sfs/contracts';
import type * as EnvModule from '../../src/config/env.js';

/**
 * Which error messages survive the trip to the client in production.
 *
 * The rule is not "anything 5xx is secret". An unexpected throw is — its text
 * comes from a library and can name hosts, queries or paths. A 503 the code
 * raises on purpose is the opposite: it exists to tell the caller that the
 * outage is ours and retrying is the right move, and blanking it out leaves
 * them with a code and no idea what to do about it.
 */

vi.mock('../../src/config/env.js', async (importOriginal) => ({
  ...(await importOriginal<typeof EnvModule>()),
  isProduction: true,
}));

const { errorHandler } = await import('../../src/middleware/error-handler.js');
const { MailUnavailableError, StorageUnavailableError } = await import('../../src/lib/errors.js');

function capture(error: unknown): { statusCode: number; body: ApiErrorBody } {
  const req = { log: { error: vi.fn(), debug: vi.fn() }, headers: {} } as unknown as Request;
  let statusCode = 0;
  let body = {} as ApiErrorBody;
  const res = {
    headersSent: false,
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: ApiErrorBody) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  errorHandler(error, req, res, vi.fn() as unknown as NextFunction);
  return { statusCode, body };
}

describe('error messages in production', () => {
  it('keeps the message of a deliberate mail outage', () => {
    const { statusCode, body } = capture(new MailUnavailableError());

    expect(statusCode).toBe(503);
    expect(body.error.code).toBe(ERROR_CODES.MAIL_UNAVAILABLE);
    expect(body.error.message).toBe('Verification email could not be sent');
  });

  it('keeps the message of a deliberate storage outage', () => {
    expect(capture(new StorageUnavailableError()).body.error.message).toBe(
      'Object storage is unavailable',
    );
  });

  it('hides the message of an unexpected throw', () => {
    const { statusCode, body } = capture(
      new Error('connect ECONNREFUSED 10.0.0.4:5432 sfs_prod'),
    );

    expect(statusCode).toBe(500);
    expect(body.error.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(body.error.message).toBe('An unexpected error occurred');
    expect(body.error.message).not.toContain('10.0.0.4');
  });
});
