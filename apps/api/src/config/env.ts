import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/**
 * Configuration is validated once, at boot, and the process refuses to start if
 * anything is missing or malformed.
 *
 * A service that starts with a broken configuration fails later, under load,
 * in a way that looks like a bug. Failing at boot turns that into a deployment
 * error with an exact message.
 */

loadDotenv();

const booleanString = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * An optional value that may legitimately be left blank.
 *
 * A `.env` file expresses "not set" as an empty string, and `z.string().url()`
 * refuses that before any transform can turn it into `undefined` — so a
 * commented-out feature would take the process down at boot with "Invalid url".
 * Emptiness is normalised first, and only a value that is actually there is
 * held to a shape.
 */
const blankAsUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const csvOrigins = z
  .string()
  .min(1)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((list) => list.length > 0, 'At least one CORS origin is required');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.string().url(),

    WEB_APP_URL: z.string().url(),
    CORS_ORIGINS: csvOrigins,

    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters of entropy'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    COOKIE_SECURE: booleanString.default('false'),
    /**
     * `lax` is correct whenever the API and the web app share a registrable
     * domain — including different ports on localhost, which browsers treat as
     * the same site. A deployment that splits them across unrelated domains
     * needs `none`, which browsers only honour on secure cookies.
     */
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    COOKIE_DOMAIN: blankAsUndefined(z.string().min(1)),

    S3_ENDPOINT: blankAsUndefined(z.string().url()),
    S3_PUBLIC_ENDPOINT: blankAsUndefined(z.string().url()),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: booleanString.default('false'),

    MAX_FILE_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(5 * 1024 * 1024 * 1024)
      .default(536870912),
    DEFAULT_USER_QUOTA_BYTES: z.coerce.number().int().min(1).default(5368709120),
    UPLOAD_TICKET_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(60),

    /**
     * Google sign-in.
     *
     * Optional as a group: with no client id the routes are not mounted at all
     * and the button does not appear, so the product runs exactly as before.
     * A half-configured client — id without secret — is refused at boot rather
     * than failing at the moment somebody tries to sign in.
     */
    GOOGLE_CLIENT_ID: blankAsUndefined(z.string().min(1)),
    GOOGLE_CLIENT_SECRET: blankAsUndefined(z.string().min(1)),
    /** Must match a redirect URI registered in the Google Cloud console. */
    GOOGLE_REDIRECT_URI: blankAsUndefined(z.string().url()),

    /**
     * Resend credentials. Optional outside production, where their absence
     * selects the console transport and verification codes are logged instead
     * of sent — which is what lets the project run with nothing to sign up for.
     */
    RESEND_API_KEY: blankAsUndefined(z.string().min(1)),
    /** Must be an address on a domain verified with the provider. */
    MAIL_FROM: z.string().min(3).default('Cloudisk <onboarding@resend.dev>'),

    /**
     * How long a deleted file stays recoverable.
     *
     * Delete has always been a soft delete here; this is what makes that
     * visible to the person who did it. The maintenance worker only removes
     * objects once this has elapsed, so "delete" means "recoverable until"
     * rather than "gone, and the sweep decides when".
     */
    TRASH_RETENTION_DAYS: z.coerce.number().int().min(0).max(365).default(30),

    ENABLE_MAINTENANCE_WORKER: booleanString.default('true'),
    MAINTENANCE_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(300),
  })
  .superRefine((env, ctx) => {
    const googleParts = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI];
    if (googleParts.some(Boolean) && !googleParts.every(Boolean)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GOOGLE_CLIENT_ID'],
        message:
          'Google sign-in needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI together, or none of them',
      });
    }

    if (env.NODE_ENV === 'production') {
      if (env.COOKIE_SAME_SITE === 'none' && !env.COOKIE_SECURE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SAME_SITE'],
          message: 'SameSite=None requires COOKIE_SECURE=true',
        });
      }
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE must be true in production',
        });
      }
      if (env.CORS_ORIGINS.some((origin) => origin.startsWith('http://'))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: 'Plaintext HTTP origins are not permitted in production',
        });
      }
      if (!env.RESEND_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['RESEND_API_KEY'],
          message:
            'RESEND_API_KEY is required in production; without it verification codes are only logged',
        });
      }
      if (/replace-me/i.test(env.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET still holds the example value',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    // Written straight to stderr: the logger itself depends on this config.
    process.stderr.write(`\nInvalid environment configuration:\n${problems}\n\n`);
    process.exit(1);
  }

  return parsed.data;
}

export const env: Env = parseEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
