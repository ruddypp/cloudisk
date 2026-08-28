import type { Agent } from 'supertest';
import type { CreateUploadResponse, FileResource } from '@sfs/contracts';
import { storage } from './harness.js';

/**
 * Task-level helpers, so each test reads as the scenario it describes rather
 * than as a sequence of HTTP calls.
 */

/** A genuine 1x1 PNG. Real bytes matter: content inspection reads them. */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export const TEXT_BYTES = Buffer.from('the quick brown fox\n', 'utf8');
/**
 * The header of an ISO base media file: a `ftyp` box declaring `isom`. Enough
 * for the inspector to recognise an MP4, which reads bytes rather than names.
 */
export const MP4_BYTES = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom', 'ascii'),
  Buffer.from([0, 0, 2, 0]),
  Buffer.from('isomiso2mp41', 'ascii'),
  Buffer.alloc(64),
]);

/** A ZIP local-file-header signature, used to impersonate another type. */
export const ZIP_BYTES = Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), Buffer.alloc(200)]);

export interface TestUser {
  agent: Agent;
  accessToken: string;
  userId: string;
  email: string;
  auth: Record<string, string>;
}

let userCounter = 0;

/** The default fixture password, which satisfies the current policy. */
export const TEST_PASSWORD = 'A-sufficiently-long-1';

/**
 * Registers and verifies, returning a signed-in user.
 *
 * Registration alone no longer produces a session: an account has to answer the
 * code sent to its own address first. Tests read the code out of the response,
 * which the API returns only when it is running on the console mail transport —
 * which is exactly what the test environment does.
 */
export async function registerUser(
  agent: Agent,
  overrides: Partial<{ email: string; password: string; displayName: string }> = {},
): Promise<TestUser> {
  userCounter += 1;
  const email = overrides.email ?? `user${userCounter}@example.com`;
  const password = overrides.password ?? TEST_PASSWORD;

  const pending = await agent
    .post('/api/v1/auth/register')
    .send({ email, password, displayName: overrides.displayName ?? `User ${userCounter}` })
    .expect(202);

  const code = pending.body.devCode as string | undefined;
  if (!code) throw new Error('Registration did not return a development verification code');

  const response = await agent
    .post('/api/v1/auth/verify-email')
    .send({ email, code })
    .expect(200);

  const accessToken = response.body.accessToken as string;
  return {
    agent,
    accessToken,
    userId: response.body.user.id as string,
    email,
    auth: { Authorization: `Bearer ${accessToken}` },
  };
}

export interface UploadOptions {
  filename?: string;
  /** Where to file it. Omitted leaves it at the top of the tree. */
  folderId?: string;
  contentType?: string;
  bytes?: Buffer;
  /** Size to declare, when the test needs it to differ from the real bytes. */
  declaredSize?: number;
  visibility?: 'PRIVATE' | 'PUBLIC';
}

/** Runs the full three-step upload and returns the READY file. */
export async function uploadFile(
  user: TestUser,
  options: UploadOptions = {},
): Promise<FileResource> {
  const bytes = options.bytes ?? PNG_BYTES;
  const filename = options.filename ?? 'picture.png';
  const contentType = options.contentType ?? 'image/png';

  const ticket = await requestUploadTicket(user, {
    filename,
    contentType,
    size: options.declaredSize ?? bytes.byteLength,
    visibility: options.visibility ?? 'PRIVATE',
    ...(options.folderId ? { folderId: options.folderId } : {}),
  });

  // Stands in for the browser POSTing straight to object storage.
  storage.putObject(storageKeyOf(ticket), bytes, contentType);

  const completed = await user.agent
    .post(`/api/v1/files/${ticket.file.id}/complete`)
    .set(user.auth)
    .send({})
    .expect(200);

  return completed.body as FileResource;
}

export async function requestUploadTicket(
  user: TestUser,
  input: {
    filename: string;
    contentType: string;
    size: number;
    visibility?: 'PRIVATE' | 'PUBLIC';
    folderId?: string;
  },
): Promise<CreateUploadResponse> {
  const response = await user.agent
    .post('/api/v1/files/uploads')
    .set(user.auth)
    .send(input)
    .expect(201);
  return response.body as CreateUploadResponse;
}

export function storageKeyOf(ticket: CreateUploadResponse): string {
  const key = ticket.upload.fields['key'];
  if (!key) throw new Error('Upload ticket did not carry a storage key');
  return key;
}
