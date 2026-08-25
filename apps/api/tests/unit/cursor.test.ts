import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../../src/lib/cursor.js';
import { AppError } from '../../src/lib/errors.js';

const sample = { value: '2026-01-01T00:00:00.000Z', id: '33333333-3333-4333-8333-333333333333' };

describe('pagination cursors', () => {
  it('round-trips', () => {
    expect(decodeCursor(encodeCursor(sample))).toEqual(sample);
  });

  it('is opaque rather than readable', () => {
    // Clients must treat it as a token to hand back, not a value to construct.
    expect(encodeCursor(sample)).not.toContain(sample.id);
  });

  it('rejects a cursor that is not decodable', () => {
    expect(() => decodeCursor('not-base64-$$$')).toThrow(AppError);
  });

  it('rejects a well-formed cursor carrying an unexpected payload', () => {
    const forged = Buffer.from(JSON.stringify({ v: 1, i: 'not-a-uuid' })).toString('base64url');
    expect(() => decodeCursor(forged)).toThrow(AppError);
  });
});
