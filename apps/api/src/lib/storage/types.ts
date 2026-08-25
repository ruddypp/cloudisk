/**
 * The boundary between the application and whatever stores the bytes.
 *
 * Business logic depends on this interface and never on the AWS SDK, which buys
 * two concrete things: swapping S3 for another provider is a single new file,
 * and the test-suite runs the real upload/download flows against an in-memory
 * implementation with no network and no containers.
 */

/** Everything a browser needs to POST bytes straight to storage. */
export interface UploadTicket {
  url: string;
  /** Must be sent as multipart form fields, before the file part. */
  fields: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObject {
  key: string;
  sizeBytes: number;
  /** Content type recorded by storage, which is the client's claim. Untrusted. */
  contentType: string | null;
  etag: string | null;
}

export interface CreateUploadTicketInput {
  key: string;
  contentType: string;
  /** Enforced by the storage service itself, not by the API process. */
  maxSizeBytes: number;
  expiresInSeconds: number;
}

export interface CreateDownloadUrlInput {
  key: string;
  expiresInSeconds: number;
  /** Filename presented to the browser's save dialog. */
  downloadFilename: string;
}

export interface StorageProvider {
  /** Presigned, size-capped ticket for a direct browser-to-storage upload. */
  createUploadTicket(input: CreateUploadTicketInput): Promise<UploadTicket>;

  /** Object metadata, or null when the object does not exist. */
  statObject(key: string): Promise<StoredObject | null>;

  /** First `length` bytes of an object, for content-type sniffing. */
  readPrefix(key: string, length: number): Promise<Buffer>;

  /** Short-lived URL that serves the object as an attachment. */
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<string>;

  deleteObject(key: string): Promise<void>;

  /** Cheap liveness probe used by the health endpoint. */
  healthCheck(): Promise<void>;
}
