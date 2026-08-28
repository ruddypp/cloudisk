import { AppError, StorageUnavailableError } from '../errors.js';
import type {
  CreateDownloadUrlInput,
  CreatePreviewUrlInput,
  CreateUploadTicketInput,
  PutObjectInput,
  StorageProvider,
  StoredObject,
  UploadTicket,
} from './types.js';

/**
 * Turns any failure from a storage provider into one the API knows how to
 * answer.
 *
 * Without this, the service layer depends on every provider remembering to
 * wrap its own errors. The S3 provider does; a future one might not, and an
 * SDK error escaping a path nobody wrapped surfaces to the user as a 500 —
 * "we are broken" — when the honest answer is 503, "try again". A client that
 * cannot tell those apart retries the wrong things.
 *
 * `AppError` passes through untouched: a deliberate refusal further down, such
 * as an object over the permitted size, is already the right answer.
 */
export class ResilientStorageProvider implements StorageProvider {
  constructor(private readonly inner: StorageProvider) {}

  createUploadTicket(input: CreateUploadTicketInput): Promise<UploadTicket> {
    return this.guard('Could not create an upload ticket', () =>
      this.inner.createUploadTicket(input),
    );
  }

  putSmallObject(input: PutObjectInput): Promise<void> {
    return this.guard('Could not store the object', () => this.inner.putSmallObject(input));
  }

  statObject(key: string): Promise<StoredObject | null> {
    return this.guard('Could not read object metadata', () => this.inner.statObject(key));
  }

  readPrefix(key: string, length: number): Promise<Buffer> {
    return this.guard('Could not read object contents', () => this.inner.readPrefix(key, length));
  }

  createDownloadUrl(input: CreateDownloadUrlInput): Promise<string> {
    return this.guard('Could not create a download URL', () =>
      this.inner.createDownloadUrl(input),
    );
  }

  createPreviewUrl(input: CreatePreviewUrlInput): Promise<string> {
    return this.guard('Could not create a preview URL', () => this.inner.createPreviewUrl(input));
  }

  deleteObject(key: string): Promise<void> {
    return this.guard('Could not delete object', () => this.inner.deleteObject(key));
  }

  healthCheck(): Promise<void> {
    return this.guard('Object storage is unavailable', () => this.inner.healthCheck());
  }

  private async guard<T>(message: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (cause) {
      if (cause instanceof AppError) throw cause;
      throw new StorageUnavailableError(message, cause);
    }
  }
}
