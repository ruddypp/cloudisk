import { buildAttachmentDisposition } from './content-disposition.js';
import type {
  CreateDownloadUrlInput,
  CreatePreviewUrlInput,
  CreateUploadTicketInput,
  PutObjectInput,
  StorageProvider,
  StoredObject,
  UploadTicket,
} from './types.js';

interface MemoryObject {
  body: Buffer;
  contentType: string;
  /**
   * Size to report, when it differs from the bytes actually held.
   *
   * Lets a test assert what the API does with an object larger than its limit
   * without allocating one. The API only ever reads the size from `statObject`
   * and the first few kilobytes for inspection, so a reported size is exactly
   * as real to it as a held one.
   */
  reportedSize?: number;
}

interface IssuedTicket {
  key: string;
  contentType: string;
  maxSizeBytes: number;
  expiresAt: number;
}

export class UploadPolicyViolation extends Error {}

/**
 * In-memory storage used by the test-suite.
 *
 * It exists so the integration tests can drive the whole upload lifecycle —
 * ticket, write, inspection, download, delete — without a network or a
 * container, while still enforcing the parts of the presigned POST policy the
 * application relies on for safety. If a change to the upload flow breaks the
 * size or content-type guarantee, a test fails here instead of a reviewer
 * discovering it against real S3.
 */
export class InMemoryStorageProvider implements StorageProvider {
  private readonly objects = new Map<string, MemoryObject>();
  private readonly tickets = new Map<string, IssuedTicket>();
  private clockNow: () => number = () => Date.now();

  /**
   * A single failure, armed by a test and consumed by the next call.
   *
   * Storage being unavailable is a state the API has to answer well and one no
   * test can produce by asking politely. Arming exactly one failure keeps the
   * fault where the test put it instead of leaving the provider broken for
   * whatever runs next.
   */
  private nextStatFailure: Error | null = null;
  private nextDownloadUrlFailure: Error | null = null;

  putSmallObject(input: PutObjectInput): Promise<void> {
    if (input.body.byteLength > input.maxSizeBytes) {
      return Promise.reject(new UploadPolicyViolation('Object exceeds the permitted size'));
    }
    this.objects.set(input.key, { body: input.body, contentType: input.contentType });
    return Promise.resolve();
  }

  createUploadTicket(input: CreateUploadTicketInput): Promise<UploadTicket> {
    const expiresAt = new Date(this.clockNow() + input.expiresInSeconds * 1000);
    this.tickets.set(input.key, {
      key: input.key,
      contentType: input.contentType,
      maxSizeBytes: input.maxSizeBytes,
      expiresAt: expiresAt.getTime(),
    });

    return Promise.resolve({
      url: `memory://uploads/${encodeURIComponent(input.key)}`,
      fields: { key: input.key, 'Content-Type': input.contentType },
      expiresAt,
    });
  }

  /**
   * Stands in for the browser's direct POST to storage, applying the same
   * conditions the real presigned policy carries.
   */
  putObject(key: string, body: Buffer, contentType: string): void {
    const ticket = this.tickets.get(key);
    if (!ticket) throw new UploadPolicyViolation('No upload ticket was issued for this key');
    if (this.clockNow() > ticket.expiresAt)
      throw new UploadPolicyViolation('Upload ticket expired');
    if (contentType !== ticket.contentType) {
      throw new UploadPolicyViolation('Content-Type does not match the signed policy');
    }
    if (body.byteLength < 1 || body.byteLength > ticket.maxSizeBytes) {
      throw new UploadPolicyViolation('Object size is outside the signed content-length-range');
    }
    this.objects.set(key, { body, contentType });
  }

  /** Writes an object bypassing ticket checks, for tests that need a hostile object. */
  forcePutObject(key: string, body: Buffer, contentType: string): void {
    this.objects.set(key, { body, contentType });
  }

  /** Stores a small prefix while reporting a much larger object. */
  forceStoreOversized(key: string, reportedSize: number, prefix: Buffer, contentType: string): void {
    this.objects.set(key, { body: prefix, contentType, reportedSize });
  }

  statObject(key: string): Promise<StoredObject | null> {
    const failure = this.takeFailure('stat');
    if (failure) return Promise.reject(failure);

    const object = this.objects.get(key);
    if (!object) return Promise.resolve(null);
    return Promise.resolve({
      key,
      sizeBytes: object.reportedSize ?? object.body.byteLength,
      contentType: object.contentType,
      etag: `"${object.body.byteLength.toString(16)}"`,
    });
  }

  readPrefix(key: string, length: number): Promise<Buffer> {
    const object = this.objects.get(key);
    return Promise.resolve(object ? object.body.subarray(0, length) : Buffer.alloc(0));
  }

  createDownloadUrl(input: CreateDownloadUrlInput): Promise<string> {
    const failure = this.takeFailure('downloadUrl');
    if (failure) return Promise.reject(failure);

    const disposition = encodeURIComponent(buildAttachmentDisposition(input.downloadFilename));
    return Promise.resolve(
      `memory://downloads/${encodeURIComponent(input.key)}?disposition=${disposition}&expires=${input.expiresInSeconds}`,
    );
  }

  createPreviewUrl(input: CreatePreviewUrlInput): Promise<string> {
    return Promise.resolve(
      `memory://previews/${encodeURIComponent(input.key)}?type=${encodeURIComponent(input.contentType)}&expires=${input.expiresInSeconds}`,
    );
  }

  deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    this.tickets.delete(key);
    return Promise.resolve();
  }

  healthCheck(): Promise<void> {
    return Promise.resolve();
  }

  // ---- test affordances -------------------------------------------------

  /** Arms one failure of `statObject`, for the next call only. */
  failNextStat(error: Error): void {
    this.nextStatFailure = error;
  }

  /** Arms one failure of `createDownloadUrl`, for the next call only. */
  failNextDownloadUrl(error: Error): void {
    this.nextDownloadUrlFailure = error;
  }

  private takeFailure(kind: 'stat' | 'downloadUrl'): Error | null {
    const failure = kind === 'stat' ? this.nextStatFailure : this.nextDownloadUrlFailure;
    if (kind === 'stat') this.nextStatFailure = null;
    else this.nextDownloadUrlFailure = null;
    return failure;
  }

  hasObject(key: string): boolean {
    return this.objects.has(key);
  }

  objectCount(): number {
    return this.objects.size;
  }

  setClock(now: () => number): void {
    this.clockNow = now;
  }

  reset(): void {
    this.objects.clear();
    this.tickets.clear();
    this.clockNow = () => Date.now();
    this.nextStatFailure = null;
    this.nextDownloadUrlFailure = null;
  }
}
