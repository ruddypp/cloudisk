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

export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  /** Refused above this. The caller has already read the bytes, so this is a
   * second, independent statement of the limit rather than the only one. */
  maxSizeBytes: number;
}

export interface CreateDownloadUrlInput {
  key: string;
  expiresInSeconds: number;
  /** Filename presented to the browser's save dialog. */
  downloadFilename: string;
}

export interface CreatePreviewUrlInput {
  key: string;
  expiresInSeconds: number;
  /** Verified content type. Sent back verbatim so the browser decodes it correctly. */
  contentType: string;
}

export interface StorageProvider {
  /** Presigned, size-capped ticket for a direct browser-to-storage upload. */
  createUploadTicket(input: CreateUploadTicketInput): Promise<UploadTicket>;

  /**
   * Writes a small object the API already holds in memory.
   *
   * Deliberately not the path uploads take: a file may be hundreds of
   * megabytes and must go straight from the browser to storage. This exists for
   * the one thing that is bounded and tiny — an avatar — where a presigned
   * round trip would be three requests to move two hundred kilobytes.
   */
  putSmallObject(input: PutObjectInput): Promise<void>;

  /** Object metadata, or null when the object does not exist. */
  statObject(key: string): Promise<StoredObject | null>;

  /** First `length` bytes of an object, for content-type sniffing. */
  readPrefix(key: string, length: number): Promise<Buffer>;

  /** Short-lived URL that serves the object as an attachment. */
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<string>;

  /**
   * Short-lived URL that serves the object inline, for an <img> tag.
   *
   * Separate from `createDownloadUrl` rather than a flag on it, so that the
   * attachment guarantee is the default everywhere and inline rendering has to
   * be asked for explicitly, at a call site that can be audited.
   */
  createPreviewUrl(input: CreatePreviewUrlInput): Promise<string>;

  deleteObject(key: string): Promise<void>;

  /** Cheap liveness probe used by the health endpoint. */
  healthCheck(): Promise<void>;
}
