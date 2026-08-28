import type { Logger } from 'pino';

declare global {
  namespace Express {
    interface Request {
      // `id` is intentionally not declared here: pino-http already augments
      // IncomingMessage with `id: ReqId`, and a second declaration of a
      // different type collides. `requestContext` always assigns a string, so
      // call sites read it through `requestId()`.
      /** Child logger already bound to this request's id. */
      log: Logger;
      /** Present only after `requireAuth` has run. */
      user?: { id: string; email: string; sessionId: string };
    }
  }
}

export {};
