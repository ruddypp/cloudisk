import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger.js';

const REQUEST_ID_HEADER = 'x-request-id';
/** Accepts only ids that are safe to echo into a response header and a log. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Gives every request an id, a bound logger, and an `X-Request-Id` response
 * header.
 *
 * When a user reports "it failed", the id in the error body points at the exact
 * log line — without it, correlating a client-side failure with a server-side
 * cause across a distributed system is guesswork.
 */
/**
 * Reads the id `requestContext` installed.
 *
 * `pino-http` types `req.id` as `string | number | object`, so the narrowing
 * happens once here rather than at every call site.
 */
export function requestId(req: Request): string {
  if (typeof req.id === 'string') return req.id;
  // pino-http's ReqId also admits numbers and objects. Only the first is worth
  // rendering; an object would stringify to '[object Object]' and be useless in
  // a support conversation.
  if (typeof req.id === 'number') return String(req.id);
  return '';
}

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const inbound = req.header(REQUEST_ID_HEADER);
  req.id = inbound && SAFE_REQUEST_ID.test(inbound) ? inbound : randomUUID();
  req.log = logger.child({ requestId: req.id });
  res.setHeader('X-Request-Id', req.id);
  next();
}
