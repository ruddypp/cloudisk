import { ERROR_CODES, type ApiErrorDetail, type ErrorCode } from '@sfs/contracts';

/**
 * Every failure the application raises deliberately is an `AppError`.
 *
 * Anything else that reaches the error handler is, by definition, unexpected:
 * it is logged with its stack and reported to the client as a generic 500. That
 * split is what keeps internal details out of responses without having to
 * remember to sanitise messages at each throw site.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: ApiErrorDetail[];
  /** Extra context for the log line only. Never serialised to the client. */
  readonly context?: Record<string, unknown>;

  constructor(params: {
    statusCode: number;
    code: ErrorCode;
    message: string;
    details?: ApiErrorDetail[];
    context?: Record<string, unknown>;
    cause?: unknown;
  }) {
    super(params.message, { cause: params.cause });
    this.name = new.target.name;
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.details = params.details;
    this.context = params.context;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(details: ApiErrorDetail[], message = 'The request payload is invalid') {
    super({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR, message, details });
  }
}

export class BadRequestError extends AppError {
  constructor(code: ErrorCode, message: string, details?: ApiErrorDetail[]) {
    super({ statusCode: 400, code, message, details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(code: ErrorCode = ERROR_CODES.UNAUTHENTICATED, message = 'Authentication required') {
    super({ statusCode: 401, code, message });
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = 'You do not have access to this resource',
    code: ErrorCode = ERROR_CODES.FORBIDDEN,
  ) {
    super({ statusCode: 403, code, message });
  }
}

/**
 * Used for resources that exist but belong to somebody else, as well as for
 * resources that genuinely do not exist.
 *
 * Answering 403 for the former would confirm that a given id is real, which
 * turns an id space into an enumeration oracle. Both cases answer 404.
 */
export class NotFoundError extends AppError {
  constructor(code: ErrorCode = ERROR_CODES.NOT_FOUND, message = 'Resource not found') {
    super({ statusCode: 404, code, message });
  }
}

export class ConflictError extends AppError {
  constructor(code: ErrorCode, message: string, context?: Record<string, unknown>) {
    super({ statusCode: 409, code, message, context });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message: string) {
    super({ statusCode: 413, code: ERROR_CODES.PAYLOAD_TOO_LARGE, message });
  }
}

export class UnsupportedMediaTypeError extends AppError {
  constructor(code: ErrorCode, message: string) {
    super({ statusCode: 415, code, message });
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests, please slow down') {
    super({ statusCode: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, message });
  }
}

export class InternalError extends AppError {
  constructor(message = 'An unexpected error occurred', cause?: unknown) {
    super({ statusCode: 500, code: ERROR_CODES.INTERNAL_ERROR, message, cause });
  }
}

export class StorageUnavailableError extends AppError {
  constructor(message = 'Object storage is unavailable', cause?: unknown) {
    super({ statusCode: 503, code: ERROR_CODES.STORAGE_UNAVAILABLE, message, cause });
  }
}

/**
 * The email provider could not be reached, or refused the message.
 *
 * A 503 rather than a 500: nothing here is wrong with the request, and the
 * caller's correct response is to try again rather than to change what it
 * sent. The provider's own reason stays in the log — it is about our account
 * with them, not about the person signing up.
 */
export class MailUnavailableError extends AppError {
  constructor(message = 'Verification email could not be sent', cause?: unknown) {
    super({ statusCode: 503, code: ERROR_CODES.MAIL_UNAVAILABLE, message, cause });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
