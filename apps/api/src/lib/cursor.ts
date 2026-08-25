import { z } from 'zod';
import { BadRequestError } from './errors.js';
import { ERROR_CODES } from '@sfs/contracts';

/**
 * Opaque cursors for keyset pagination.
 *
 * The cursor carries the sort value of the last row on the page plus its id.
 * The id is what makes the ordering total: sort values are not unique — two
 * files can share a size, a name, or a creation instant — and a keyset built on
 * a non-unique column alone would skip or repeat rows at page boundaries.
 *
 * It is base64url-encoded to signal to clients that it is an implementation
 * detail to pass back verbatim, not a value to construct.
 */

const cursorPayloadSchema = z.object({
  /** Sort value of the last row, serialised as a string. */
  v: z.string(),
  /** Tie-breaker: the last row's id. */
  i: z.string().uuid(),
});

export interface Cursor {
  value: string;
  id: string;
}

export function encodeCursor(cursor: Cursor): string {
  const payload = JSON.stringify({ v: cursor.value, i: cursor.id });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeCursor(encoded: string): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestError(ERROR_CODES.VALIDATION_ERROR, 'Malformed pagination cursor', [
      { path: 'query.cursor', message: 'Cursor is not decodable' },
    ]);
  }

  const result = cursorPayloadSchema.safeParse(parsed);
  if (!result.success) {
    throw new BadRequestError(ERROR_CODES.VALIDATION_ERROR, 'Malformed pagination cursor', [
      { path: 'query.cursor', message: 'Cursor payload is not recognised' },
    ]);
  }

  return { value: result.data.v, id: result.data.i };
}
