'use client';

import type { PendingVerificationResponse } from '@sfs/contracts';

/**
 * What the sign-up screen hands to the code screen.
 *
 * Kept in `sessionStorage` rather than in the URL. The address is already in
 * the query string — it is what the person just typed — but `devCode` is a live
 * credential on a development server, and credentials do not belong in a URL
 * that lands in history, in a referrer, or in a screenshot.
 *
 * Session-scoped, so closing the tab discards it.
 */

const KEY = 'sfs.pending-verification';

export function rememberPendingVerification(pending: PendingVerificationResponse): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(pending));
  } catch {
    // Private windows and blocked site data both throw here. The code screen
    // works without this; it just cannot pre-fill anything.
  }
}

export function readPendingVerification(email: string): PendingVerificationResponse | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as PendingVerificationResponse;
    // Only for the address actually being verified, so a stale entry from an
    // earlier attempt cannot pre-fill the wrong screen.
    return parsed.email === email ? parsed : null;
  } catch {
    return null;
  }
}

export function forgetPendingVerification(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clean up if it could never be written.
  }
}
