import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { ERROR_CODES, type ApiErrorBody } from '@sfs/contracts';
import { AppError, InternalError, NotFoundError, ValidationError } from '../lib/errors.js';
import { isProduction } from '../config/env.js';
import { toValidationDetails } from './validate.js';
import { requestId } from './request-context.js';

/** Catch-all for unmatched routes, so a 404 has the same body shape as any error. */
export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(ERROR_CODES.NOT_FOUND, 'This endpoint does not exist'));
}

/**
 * The single place an error becomes an HTTP response.
 *
 * Handlers throw domain errors and never touch `res` on a failure path, which
 * keeps status codes, the response envelope and the logging policy consistent
 * across every route instead of being re-decided at each throw site.
 */
export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Delegating to Express is the only correct move once headers are out: the
  // response is already committed and it must be destroyed, not rewritten.
  if (res.headersSent) {
    next(error);
    return;
  }

  const appError = normalize(error);

  const logPayload = {
    err: appError,
    statusCode: appError.statusCode,
    code: appError.code,
    ...(appError.context ?? {}),
  };

  // Client mistakes are routine and stay at debug; server faults are incidents.
  if (appError.statusCode >= 500) {
    req.log.error(logPayload, appError.message);
  } else {
    req.log.debug(logPayload, appError.message);
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      /*
        What gets hidden in production is the message of an error nobody wrote:
        an unexpected throw, normalised into `InternalError`, whose text can
        name internal hosts, queries or paths.

        A deliberate 503 — storage down, mail provider refusing — carries a
        message its author chose for the person reading it, and replacing that
        with "an unexpected error occurred" costs the caller the one piece of
        information that tells them to try again rather than to give up.
      */
      message:
        isProduction && appError.code === ERROR_CODES.INTERNAL_ERROR
          ? 'An unexpected error occurred'
          : appError.message,
      ...(appError.details ? { details: appError.details } : {}),
      requestId: requestId(req),
    },
  };

  res.status(appError.statusCode).json(body);
}

function normalize(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (error instanceof ZodError) {
    return new ValidationError(toValidationDetails(error));
  }

  // Express' JSON body parser rejects malformed payloads with a SyntaxError.
  if (error instanceof SyntaxError && 'body' in error) {
    return new AppError({
      statusCode: 400,
      code: ERROR_CODES.MALFORMED_JSON,
      message: 'Request body is not valid JSON',
    });
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return fromPrisma(error);
  }

  return new InternalError(
    error instanceof Error ? error.message : 'An unexpected error occurred',
    error,
  );
}

function fromPrisma(error: Prisma.PrismaClientKnownRequestError): AppError {
  switch (error.code) {
    case 'P2002': // unique constraint
      return new AppError({
        statusCode: 409,
        code: ERROR_CODES.EMAIL_ALREADY_REGISTERED,
        message: 'That value is already in use',
        context: { target: error.meta?.['target'] },
        cause: error,
      });
    case 'P2025': // record required but not found
      return new NotFoundError(ERROR_CODES.NOT_FOUND, 'Resource not found');
    default:
      return new InternalError('A database error occurred', error);
  }
}
