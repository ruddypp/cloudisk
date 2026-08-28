import type { ApiErrorBody, ApiErrorDetail, ErrorCode } from '@sfs/contracts';
import { API_BASE_URL } from './config';

/**
 * The single way this app talks to the API.
 *
 * It owns three things that are easy to get wrong if they are spread across
 * components: where the access token lives, what happens when it expires, and
 * how a failure becomes something a person can read.
 */

/**
 * The access token is held in a module variable and never written to
 * `localStorage` or a readable cookie.
 *
 * It dies with the tab, which is the point: a token that is not persisted
 * anywhere cannot be stolen by a script that runs later, and there is no copy
 * left behind on a shared machine. Continuity across reloads comes from the
 * httpOnly refresh cookie instead, which script cannot read at all.
 */
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/**
 * Called when a request could not be authenticated and refreshing did not help.
 *
 * At that point the session is gone for good and the only useful thing left is
 * to send the person to sign in. Without this the app sits on the dashboard
 * showing "invalid refresh token" as if it were a problem loading files, and
 * offers no way forward.
 *
 * A callback rather than a redirect here, because this module knows nothing
 * about routing and should not start knowing.
 */
let onSessionExpired: (() => void) | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/** A failure the API described. Carries the machine-readable code. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR';
  readonly details: ApiErrorDetail[];
  readonly requestId: string | null;

  constructor(params: {
    status: number;
    code: ErrorCode | 'NETWORK_ERROR';
    message: string;
    details?: ApiErrorDetail[];
    requestId?: string | null;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details ?? [];
    this.requestId = params.requestId ?? null;
  }

  /** The message for a specific form field, when the API named one. */
  fieldError(field: string): string | undefined {
    return this.details.find((detail) => detail.path === `body.${field}`)?.message;
  }
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  /**
   * Sent as JSON, unless it is a `Blob` — an avatar goes up as raw bytes with
   * the file's own type, which is the one body in this app that is not JSON.
   */
  body?: unknown;
  /** Attach the access token. Off for the public share endpoints. */
  authenticated?: boolean;
}

/**
 * A single in-flight refresh, shared by every caller.
 *
 * When a page loads and fires several requests at once, they all get a 401
 * together. Without this, each would start its own refresh, and because refresh
 * tokens rotate, the second one to arrive would present a token the first had
 * already consumed — which the API correctly treats as a stolen token and
 * responds to by revoking the entire session. Deduplicating is not an
 * optimisation here; it is what keeps the app from logging itself out.
 */
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });

      if (!response.ok) {
        setAccessToken(null);
        return false;
      }

      const session = (await response.json()) as { accessToken: string };
      setAccessToken(session.accessToken);
      return true;
    } catch {
      setAccessToken(null);
      return false;
    } finally {
      // Cleared in a microtask so every caller awaiting this attempt resolves
      // from it before a subsequent 401 can start a new one.
      queueMicrotask(() => {
        refreshInFlight = null;
      });
    }
  })();

  return refreshInFlight;
}

/** Attempts to restore a session from the refresh cookie. Used on app start. */
export async function restoreSession(): Promise<boolean> {
  return refreshSession();
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const { body, authenticated = true, headers, ...rest } = options;

  const isBinary = body instanceof Blob;
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !isBinary) requestHeaders.set('Content-Type', 'application/json');
  if (isBinary) requestHeaders.set('Content-Type', body.type);
  if (authenticated && accessToken) {
    requestHeaders.set('Authorization', `Bearer ${accessToken}`);
  }

  return fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers: requestHeaders,
    // Carries the refresh cookie. The API allowlists this origin explicitly.
    credentials: 'include',
    ...(body !== undefined ? { body: isBinary ? body : JSON.stringify(body) } : {}),
  });
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response;

  try {
    response = await send(path, options);
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Could not reach the server. Check your connection and try again.',
    });
  }

  // One retry, and only after a refresh that actually succeeded. Retrying
  // blindly would loop against a genuinely expired session.
  if (response.status === 401 && options.authenticated !== false) {
    if (await refreshSession()) {
      response = await send(path, options);
    } else {
      // Refresh failed, so this is not a hiccup — the session is over.
      onSessionExpired?.();
    }
  }

  if (response.status === 204) return undefined as T;

  if (!response.ok) throw await toApiError(response);

  return (await response.json()) as T;
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const payload = (await response.json()) as ApiErrorBody;
    return new ApiError({
      status: response.status,
      code: payload.error.code,
      message: payload.error.message,
      details: payload.error.details,
      requestId: payload.error.requestId,
    });
  } catch {
    // A proxy timing out or a gateway erroring returns HTML, not the envelope.
    return new ApiError({
      status: response.status,
      code: 'INTERNAL_ERROR',
      message: `The server returned an unexpected response (${response.status}).`,
    });
  }
}
