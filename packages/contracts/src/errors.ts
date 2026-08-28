/**
 * The complete set of machine-readable error codes the API can return.
 *
 * Clients branch on `code`, never on `message`: messages are for humans and are
 * free to change, codes are part of the contract.
 */
export const ERROR_CODES = {
  // 400
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  MALFORMED_JSON: 'MALFORMED_JSON',
  UPLOAD_NOT_PENDING: 'UPLOAD_NOT_PENDING',
  FOLDER_TOO_DEEP: 'FOLDER_TOO_DEEP',
  UPLOAD_INCOMPLETE: 'UPLOAD_INCOMPLETE',
  FILE_TYPE_MISMATCH: 'FILE_TYPE_MISMATCH',
  FILE_TYPE_NOT_ALLOWED: 'FILE_TYPE_NOT_ALLOWED',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  FILE_EMPTY: 'FILE_EMPTY',

  // 400
  INVALID_VERIFICATION_CODE: 'INVALID_VERIFICATION_CODE',
  VERIFICATION_EXPIRED: 'VERIFICATION_EXPIRED',

  // 401
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  SESSION_REVOKED: 'SESSION_REVOKED',

  // 403
  FORBIDDEN: 'FORBIDDEN',
  // The account exists and the password was right, but the address is unproven.
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',

  // 404
  NOT_FOUND: 'NOT_FOUND',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  FOLDER_NOT_FOUND: 'FOLDER_NOT_FOUND',
  SHARE_NOT_FOUND: 'SHARE_NOT_FOUND',

  // 409
  EMAIL_ALREADY_REGISTERED: 'EMAIL_ALREADY_REGISTERED',
  EMAIL_ALREADY_VERIFIED: 'EMAIL_ALREADY_VERIFIED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  FOLDER_CYCLE: 'FOLDER_CYCLE',

  // 405 / 406 / 413 / 415 / 429
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  NOT_ACCEPTABLE: 'NOT_ACCEPTABLE',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',

  // 500 / 503
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  MAIL_UNAVAILABLE: 'MAIL_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** A single field-level validation problem. */
export interface ApiErrorDetail {
  /** Dot/bracket path to the offending field, e.g. `body.email`. */
  path: string;
  message: string;
}

/** Every non-2xx response from the API has exactly this shape. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: ApiErrorDetail[];
    /** Correlates a client-visible failure with a server log line. */
    requestId: string;
  };
}
