'use client';

import { useEffect, useState } from 'react';
import type { AuthProvidersResponse } from '@sfs/contracts';
import { API_BASE_URL } from '@/lib/config';
import { apiRequest } from '@/lib/api-client';

/**
 * Continue with Google.
 *
 * Whether this appears is a property of the server, not of the build: the app
 * asks `/auth/providers` and draws nothing if no client is configured. A button
 * that leads to a 404 is worse than no button, and hard-coding it at build time
 * would mean one bundle per deployment.
 *
 * It is a plain anchor, not a fetch. The flow is a top-level navigation to
 * Google and back — an XHR could neither show the consent screen nor set the
 * cookie that ends it.
 */
export function GoogleSignInButton() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let active = true;

    void apiRequest<AuthProvidersResponse>('/api/v1/auth/providers', { authenticated: false })
      .then((providers) => {
        if (active) setAvailable(providers.google);
      })
      // A server that cannot answer is a server that cannot start the flow.
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  if (!available) return null;

  return (
    <>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-line" />
        <span className="text-[12px] text-faint">or</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <a
        href={`${API_BASE_URL}/api/v1/auth/google`}
        className="inline-flex h-11 w-full items-center justify-center gap-3 rounded-control border border-line-strong bg-surface text-sm font-semibold text-ink transition-colors hover:bg-sunken"
      >
        <GoogleGlyph />
        Continue with Google
      </a>
    </>
  );
}

/** Google's mark, in its own colours — the one place this palette gives way. */
function GoogleGlyph() {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false" className="size-[18px]">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  );
}
