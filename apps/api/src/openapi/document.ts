import type { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  createAbuseReportSchema,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  listFilesQuerySchema,
  loginRequestSchema,
  registerRequestSchema,
  updateFileRequestSchema,
} from '@sfs/contracts';
import { env } from '../config/env.js';
import { z } from 'zod';
import {
  apiErrorSchema,
  authSessionSchema,
  createUploadResponseSchema,
  currentUserSchema,
  fileListSchema,
  fileResourceSchema,
  publicFileSchema,
} from './response-schemas.js';

/**
 * The OpenAPI 3.1 description of this API, assembled from the same Zod schemas
 * the server validates with.
 *
 * The path table is written out explicitly rather than inferred from the router:
 * status codes, their meanings, and the reasoning behind them are part of the
 * contract, and inference cannot recover any of it.
 */

const registry: Record<string, unknown> = {};

/** Registers a schema under `#/components/schemas/<name>` and returns a $ref. */
function ref(name: string, schema: ZodTypeAny): { $ref: string } {
  // `zodToJsonSchema` declares its parameter as `ZodSchema<any>`, so passing any
  // schema is an "unsafe argument" by the linter's reckoning. The conversion is
  // exactly what this function exists to do.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  registry[name] ??= zodToJsonSchema(schema, { target: 'jsonSchema7', $refStrategy: 'none' });
  return { $ref: `#/components/schemas/${name}` };
}

function jsonBody(schemaRef: unknown, description: string, required = true) {
  return { description, required, content: { 'application/json': { schema: schemaRef } } };
}

function jsonResponse(schemaRef: unknown, description: string) {
  return { description, content: { 'application/json': { schema: schemaRef } } };
}

function errorResponse(description: string) {
  return jsonResponse(ref('ApiError', apiErrorSchema), description);
}

/** Applied to every operation, so error handling is documented once. */
const COMMON_ERRORS = {
  '400': errorResponse('The request failed validation.'),
  '405': errorResponse('The path exists but does not support this method. See the Allow header.'),
  '406': errorResponse('The Accept header does not admit application/json.'),
  '415': errorResponse('A request body was sent as something other than application/json.'),
  '429': errorResponse('Rate limit exceeded.'),
  '500': errorResponse('Unexpected server error.'),
};

const AUTH_REQUIRED = {
  '401': errorResponse('Missing, expired, or invalid access token.'),
};

function queryParameters(schema: ZodTypeAny) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const jsonSchema = zodToJsonSchema(schema, { target: 'jsonSchema7', $refStrategy: 'none' }) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };

  return Object.entries(jsonSchema.properties ?? {}).map(([name, propertySchema]) => ({
    name,
    in: 'query' as const,
    required: jsonSchema.required?.includes(name) ?? false,
    schema: propertySchema,
  }));
}

const fileIdParameter = {
  name: 'fileId',
  in: 'path' as const,
  required: true,
  schema: { type: 'string', format: 'uuid' },
};

const shareTokenParameter = {
  name: 'token',
  in: 'path' as const,
  required: true,
  schema: { type: 'string', minLength: 43, maxLength: 43, pattern: '^[A-Za-z0-9_-]+$' },
};

const abuseReportAcknowledgementSchema = z.object({
  reference: z.string().describe('For the reporter to quote. Not a lookup key.'),
  receivedAt: z.string().datetime(),
});

const previewUrlSchema = z.object({
  url: z.string().url().describe('Presigned, expiring, served inline. Intended for an <img> tag.'),
  contentType: z.string().describe('The type established by inspecting the bytes.'),
  expiresAt: z.string().datetime(),
});

const downloadUrlSchema = z.object({
  url: z.string().url().describe('Presigned, expiring, and forced to download as an attachment.'),
  filename: z.string(),
  expiresAt: z.string().datetime(),
});

export function buildOpenApiDocument(): Record<string, unknown> {
  const paths = {
    '/api/v1/auth/register': {
      post: {
        tags: ['Authentication'],
        summary: 'Create an account and start a session',
        security: [],
        requestBody: jsonBody(ref('RegisterRequest', registerRequestSchema), 'New account details'),
        responses: {
          '201': {
            ...jsonResponse(
              ref('AuthSession', authSessionSchema),
              'Account created. The refresh token is set as an httpOnly cookie.',
            ),
            headers: {
              Location: {
                description: 'The resource representing the new account.',
                schema: { type: 'string', example: '/api/v1/auth/me' },
              },
            },
          },
          '409': errorResponse('That email address is already registered.'),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Exchange credentials for a session',
        security: [],
        requestBody: jsonBody(ref('LoginRequest', loginRequestSchema), 'Credentials'),
        responses: {
          '200': jsonResponse(ref('AuthSession', authSessionSchema), 'Signed in.'),
          '401': errorResponse(
            'Invalid credentials. Identical for an unknown email and a wrong password, by design.',
          ),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/auth/refresh': {
      post: {
        tags: ['Authentication'],
        summary: 'Rotate the refresh token and mint a new access token',
        description:
          'Reads the refresh token from its httpOnly cookie. Every call invalidates the token it consumed. Presenting an already-rotated token revokes the entire session family.',
        security: [],
        responses: {
          '200': jsonResponse(ref('AuthSession', authSessionSchema), 'Session refreshed.'),
          '401': errorResponse('Refresh token missing, expired, or already used.'),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/auth/logout': {
      post: {
        tags: ['Authentication'],
        summary: 'Revoke the current session',
        security: [],
        responses: { '204': { description: 'Signed out.' }, ...COMMON_ERRORS },
      },
    },

    '/api/v1/auth/logout-all': {
      post: {
        tags: ['Authentication'],
        summary: 'Revoke every session for the current user',
        responses: {
          '204': { description: 'All sessions revoked.' },
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/auth/me': {
      get: {
        tags: ['Authentication'],
        summary: 'Current user and storage usage',
        responses: {
          '200': jsonResponse(ref('CurrentUser', currentUserSchema), 'Profile and quota.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/uploads': {
      post: {
        tags: ['Files'],
        summary: 'Reserve a file and obtain a direct-to-storage upload ticket',
        description:
          'Step 1 of 3. Checks quota, creates a PENDING file, and returns a presigned POST whose policy caps the upload size at object storage. The bytes never pass through this API.',
        requestBody: jsonBody(
          ref('CreateUploadRequest', createUploadRequestSchema),
          'Declared filename, content type, and size',
        ),
        responses: {
          '201': {
            ...jsonResponse(
              ref('CreateUploadResponse', createUploadResponseSchema),
              'Reservation created and upload ticket issued.',
            ),
            headers: {
              Location: {
                description: 'The file resource that was created.',
                schema: { type: 'string', example: '/api/v1/files/{fileId}' },
              },
            },
          },
          '409': errorResponse('The upload would exceed the storage quota.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/{fileId}/complete': {
      post: {
        tags: ['Files'],
        summary: 'Confirm an upload after the bytes have been written',
        description:
          'Step 3 of 3. Verifies the object exists, measures its real size, and checks its magic bytes against the declared content type. A mismatch fails the upload and deletes the object.',
        parameters: [fileIdParameter],
        requestBody: jsonBody(
          ref('CompleteUploadRequest', completeUploadRequestSchema),
          'Optional integrity checksum',
          false,
        ),
        responses: {
          '200': jsonResponse(ref('File', fileResourceSchema), 'File is ready.'),
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
          // Stated after the spread so this meaning replaces the generic one.
          '415': errorResponse('Stored bytes do not match the declared content type.'),
        },
      },
    },

    '/api/v1/files': {
      get: {
        tags: ['Files'],
        summary: "List the caller's files",
        description: 'Cursor paginated. Pass `pageInfo.nextCursor` back as `cursor`.',
        parameters: queryParameters(listFilesQuerySchema),
        responses: {
          '200': jsonResponse(ref('FileList', fileListSchema), 'One page of files.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/{fileId}': {
      get: {
        tags: ['Files'],
        summary: 'Retrieve one file',
        parameters: [fileIdParameter],
        responses: {
          '200': jsonResponse(ref('File', fileResourceSchema), 'The file.'),
          '404': errorResponse(
            'Not found. Returned identically for a file that does not exist and one owned by somebody else.',
          ),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
      patch: {
        tags: ['Files'],
        summary: 'Rename a file or change its visibility',
        description:
          'Switching to PRIVATE destroys the share token, so every link previously handed out stops working. `rotateShareToken` reissues a token while staying public.',
        parameters: [fileIdParameter],
        requestBody: jsonBody(
          ref('UpdateFileRequest', updateFileRequestSchema),
          'Fields to change',
        ),
        responses: {
          '200': jsonResponse(ref('File', fileResourceSchema), 'Updated file.'),
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
      delete: {
        tags: ['Files'],
        summary: 'Delete a file',
        description:
          'Soft delete: the file leaves the API immediately and its stored object is removed by the maintenance worker.',
        parameters: [fileIdParameter],
        responses: {
          '204': { description: 'Deleted.' },
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/{fileId}/download': {
      get: {
        tags: ['Files'],
        summary: 'Download a file the caller owns',
        description:
          'Redirects to a short-lived storage URL that serves the object as an attachment. The API authorises; storage transfers.',
        parameters: [fileIdParameter],
        responses: {
          '302': {
            description: 'Redirect to a presigned download URL.',
            headers: { Location: { schema: { type: 'string', format: 'uri' } } },
          },
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/{fileId}/download-url': {
      get: {
        tags: ['Files'],
        summary: 'Get a signed download URL as JSON',
        description:
          'The same authorisation and the same signed URL as the redirect above, returned in a body. A browser cannot attach an Authorization header to a navigation, so a single-page client fetches the URL with its token and then navigates to it.',
        parameters: [fileIdParameter],
        responses: {
          '200': jsonResponse(ref('DownloadUrl', downloadUrlSchema), 'A short-lived download URL.'),
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/files/{fileId}/preview-url': {
      get: {
        tags: ['Files'],
        summary: 'Get a URL that renders this file as an image',
        description:
          'Raster images only — jpeg, png, gif, webp, avif, bmp. Everything else answers 415. This is the single exception to the rule that stored files are served only as attachments, and it is narrow on purpose: the decision is made on the content type the server established by reading the bytes, SVG is excluded because it can carry script, and the URL is meant for an <img> tag, which decodes to pixels and never executes a response.',
        parameters: [fileIdParameter],
        responses: {
          '200': jsonResponse(ref('PreviewUrl', previewUrlSchema), 'A short-lived preview URL.'),
          '404': errorResponse('No such file for this user.'),
          ...AUTH_REQUIRED,
          ...COMMON_ERRORS,
          '415': errorResponse('This file type cannot be previewed.'),
        },
      },
    },

    '/api/v1/shares/{token}': {
      get: {
        tags: ['Sharing'],
        summary: 'Metadata for a publicly shared file',
        description: 'No authentication. Never discloses the file id or the owner’s email.',
        security: [],
        parameters: [shareTokenParameter],
        responses: {
          '200': jsonResponse(ref('PublicFile', publicFileSchema), 'Public file metadata.'),
          '404': errorResponse('Unknown, revoked, or no longer public.'),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/shares/{token}/reports': {
      post: {
        tags: ['Sharing'],
        summary: 'Report a shared file as illegal, infringing, or abusive',
        description:
          'The OWASP File Upload Cheat Sheet asks that a service hosting user files let people report illegal content and let copyright owners report abuse. No authentication: whoever holds the link is exactly who needs this. Answers identically whether or not the token resolves, so it cannot be used to test tokens.',
        security: [],
        parameters: [shareTokenParameter],
        requestBody: jsonBody(
          ref('CreateAbuseReport', createAbuseReportSchema),
          'The reason, and optionally details and a contact address',
        ),
        responses: {
          '201': jsonResponse(
            ref('AbuseReportAcknowledgement', abuseReportAcknowledgementSchema),
            'The report was recorded.',
          ),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/shares/{token}/preview': {
      get: {
        tags: ['Sharing'],
        summary: 'Render a shared image',
        description:
          'Redirects to a short-lived inline URL. A redirect rather than JSON because it is consumed directly by an <img src> on a server-rendered page. Raster images only; anything else is 404.',
        security: [],
        parameters: [shareTokenParameter],
        responses: {
          '302': {
            description: 'Redirect to a presigned inline URL.',
            headers: { Location: { schema: { type: 'string', format: 'uri' } } },
          },
          '404': errorResponse('Unknown, revoked, no longer public, or not an image.'),
          ...COMMON_ERRORS,
        },
      },
    },

    '/api/v1/shares/{token}/download': {
      get: {
        tags: ['Sharing'],
        summary: 'Download a publicly shared file',
        security: [],
        parameters: [shareTokenParameter],
        responses: {
          '302': {
            description: 'Redirect to a presigned download URL.',
            headers: { Location: { schema: { type: 'string', format: 'uri' } } },
          },
          '404': errorResponse('Unknown, revoked, or no longer public.'),
          ...COMMON_ERRORS,
        },
      },
    },

    '/healthz': {
      get: {
        tags: ['Operations'],
        summary: 'Liveness probe',
        security: [],
        responses: { '200': { description: 'Process is alive.' } },
      },
    },

    '/readyz': {
      get: {
        tags: ['Operations'],
        summary: 'Readiness probe',
        description: 'Verifies the database and the storage bucket are reachable.',
        security: [],
        responses: {
          '200': { description: 'Ready to serve traffic.' },
          '503': { description: 'A dependency is unavailable.' },
        },
      },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'Secure File Storage API',
      version: '1.0.0',
      description: [
        'Authenticated file storage with per-file public/private sharing.',
        '',
        'Uploads are three steps: reserve (`POST /files/uploads`), send the bytes',
        'straight to object storage with the returned presigned ticket, then confirm',
        '(`POST /files/{fileId}/complete`). Large files never traverse this API.',
        '',
        'Every error response uses one envelope: `{ error: { code, message, details?, requestId } }`.',
        'Clients branch on `code`; `message` is for humans and may change.',
      ].join('\n'),
    },
    servers: [{ url: env.WEB_APP_URL.replace(/:\d+$/, `:${env.PORT}`), description: 'Local' }],
    tags: [
      { name: 'Authentication', description: 'Registration, sessions, and token rotation.' },
      { name: 'Files', description: "Upload lifecycle and management of the caller's own files." },
      { name: 'Sharing', description: 'Anonymous access to files their owner made public.' },
      { name: 'Operations', description: 'Health probes.' },
    ],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description:
            'Short-lived access token from login, register, or refresh. The refresh token itself is an httpOnly cookie and is never sent in a header.',
        },
      },
      schemas: registry,
    },
    paths,
  };
}
