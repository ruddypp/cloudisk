import pino from 'pino';
import { env, isProduction, isTest } from '../config/env.js';

/**
 * Structured JSON logs in production, human-readable output in development.
 *
 * The redaction list is the important part: request logging is the most common
 * way credentials end up in a log aggregator, so the fields that can carry them
 * are stripped centrally rather than at each call site.
 */
export const logger = pino({
  level: isTest ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'password',
      '*.password',
      'passwordHash',
      '*.passwordHash',
      'accessToken',
      '*.accessToken',
      'refreshToken',
      '*.refreshToken',
      'tokenHash',
      '*.tokenHash',
    ],
    censor: '[redacted]',
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' },
        },
      }),
});

export type Logger = typeof logger;
