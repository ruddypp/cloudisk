import type { NextFunction, Request, Response } from 'express';
import type { ZodError, ZodTypeAny, z } from 'zod';
import type { ApiErrorDetail } from '@sfs/contracts';
import { ValidationError } from '../lib/errors.js';

type RequestPart = 'body' | 'query' | 'params';

type Schemas = Partial<Record<RequestPart, ZodTypeAny>>;

export function toValidationDetails(error: ZodError, prefix?: string): ApiErrorDetail[] {
  return error.issues.map((issue) => ({
    path: [prefix, ...issue.path.map(String)].filter(Boolean).join('.'),
    message: issue.message,
  }));
}

/**
 * Validates and *replaces* the request parts with their parsed output.
 *
 * Replacing matters as much as validating: downstream handlers then receive
 * values that are typed, coerced and stripped of unknown keys, so no route can
 * accidentally read a field nobody validated.
 */
export function validate(schemas: Schemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const details: ApiErrorDetail[] = [];

    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part]);
      if (!result.success) {
        details.push(...toValidationDetails(result.error, part));
        continue;
      }

      // `req.query` is a getter on Express 5, so it is redefined rather than
      // assigned; body and params are plain properties.
      if (part === 'query') {
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          configurable: true,
        });
      } else {
        req[part] = result.data as never;
      }
    }

    if (details.length > 0) {
      next(new ValidationError(details));
      return;
    }
    next();
  };
}

/**
 * Typed accessors for the parts `validate` has already parsed.
 *
 * The schema argument is unused at runtime; it is there purely so a handler
 * names the same schema its route validated with, and gets that schema's output
 * type back. Passing the wrong one is then a compile error rather than a cast
 * that quietly lies.
 */
export function body<T extends ZodTypeAny>(req: Request, _schema: T): z.infer<T> {
  return req.body as z.infer<T>;
}
export function query<T extends ZodTypeAny>(req: Request, _schema: T): z.infer<T> {
  return req.query;
}
export function params<T extends ZodTypeAny>(req: Request, _schema: T): z.infer<T> {
  return req.params;
}
