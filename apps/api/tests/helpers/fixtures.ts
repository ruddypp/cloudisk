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

export async function registerUser(
  agent: Agent,
  overrides: Partial<{ email: string; password: string; displayName: string }> = {},
): Promise<TestUser> {
  userCounter += 1;
  const email = overrides.email ?? `user${userCounter}@example.com`;
  const password = overrides.password ?? 'a-sufficiently-long-1';

  const response = await agent
    .post('/api/v1/auth/register')
    .send({ email, password, displayName: overrides.displayName ?? `User ${userCounter}` })
    .expect(201);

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
  input: { filename: string; contentType: string; size: number; visibility?: 'PRIVATE' | 'PUBLIC' },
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
