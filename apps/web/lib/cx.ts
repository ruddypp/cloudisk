/**
 * Joins class names, skipping anything falsy.
 *
 * Deliberately in its own module with no `'use client'` directive. It lives in
 * a pure module because server components use it too, and importing anything
 * from a client module — even a plain function — makes React treat it as a
 * client reference and fail at render.
 */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}
