'use client';

import { useEffect, useState } from 'react';

/**
 * A value that lags behind, on purpose.
 *
 * Search is live — the list updates as you type — but a request per keystroke
 * would put ten queries on the server to answer one question, and the nine
 * early ones are answers nobody reads. Waiting for a pause in typing sends one.
 *
 * Clearing the field is exempt: emptying a search box is a decision, not a
 * pause, and the full list should come back at once rather than a beat later.
 */
export function useDebounced<T>(value: T, delayMs: number, immediate = false): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    if (immediate) {
      setSettled(value);
      return;
    }

    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs, immediate]);

  return settled;
}
