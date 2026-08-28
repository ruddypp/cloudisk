import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env.js';
import { StorageUnavailableError } from '../errors.js';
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

/**
 * S3-compatible storage, exercised against MinIO in development and Amazon S3
 * in production. Only environment variables differ between the two.
 */
export class S3StorageProvider implements StorageProvider {
  /** Used for server-side calls: stat, read, delete. May use an internal address. */
  private readonly client: S3Client;
  /**
   * Used only for signing URLs handed to browsers.
   *
   * When the API reaches storage over an internal network — a compose network,
   * a VPC endpoint — the host it uses is unreachable from the user's machine.
   * Signing with the browser-facing host keeps the signature valid for the URL
   * the browser will actually request.
   */
  private readonly signingClient: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket = env.S3_BUCKET;

    const baseConfig = {
      region: env.S3_REGION,
      /*
        Recent AWS SDK versions attach a CRC32 checksum header to every write by
        default. Amazon S3 understands it; several S3-compatible services do not,
        and answer "a header you provided implies functionality that is not
        implemented" — which is a confusing way to be told an upload was refused
        for a reason the caller never asked for. Sending the checksum only where
        the operation actually requires one keeps this code portable across the
        providers this project is meant to run on, MinIO included.
      */
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    };

    this.client = new S3Client({
      ...baseConfig,
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    });

    const publicEndpoint = env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT;
    this.signingClient = publicEndpoint
      ? new S3Client({ ...baseConfig, endpoint: publicEndpoint })
      : this.client;
  }

  /**
   * A presigned POST rather than a presigned PUT.
   *
   * POST policies carry conditions that the storage service enforces itself.
   * `content-length-range` means an oversized upload is rejected by S3 during
   * the transfer — the API never has to receive the bytes to find out. A PUT
   * signature has no equivalent: the client could send any number of bytes and
   * the limit would only be discovered afterwards, once the data already exists.
   */
  async createUploadTicket(input: CreateUploadTicketInput): Promise<UploadTicket> {
    try {
      const presigned = await createPresignedPost(this.signingClient, {
        Bucket: this.bucket,
        Key: input.key,
        Expires: input.expiresInSeconds,
        Fields: {
          'Content-Type': input.contentType,
        },
        Conditions: [
          ['content-length-range', 1, input.maxSizeBytes],
          // Pins the declared type: the client cannot sign for `image/png` and
          // then upload with a different Content-Type header.
          ['eq', '$Content-Type', input.contentType],
          ['eq', '$key', input.key],
        ],
      });

      return {
        url: presigned.url,
        fields: presigned.fields,
        expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
      };
    } catch (cause) {
      throw new StorageUnavailableError('Could not create an upload ticket', cause);
    }
  }

  async putSmallObject(input: PutObjectInput): Promise<void> {
    if (input.body.byteLength > input.maxSizeBytes) {
      throw new StorageUnavailableError('Object exceeds the permitted size');
    }

    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
          // Stored objects are private. Reads happen through presigned URLs,
          // never through a public bucket policy.
          ContentLength: input.body.byteLength,
        }),
      );
    } catch (cause) {
      throw new StorageUnavailableError('Could not store the object', cause);
    }
  }

  async statObject(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        key,
        sizeBytes: Number(result.ContentLength ?? 0),
        contentType: result.ContentType ?? null,
        etag: result.ETag ?? null,
      };
    } catch (cause) {
      if (isNotFound(cause)) return null;
      throw new StorageUnavailableError('Could not read object metadata', cause);
    }
  }

  async readPrefix(key: string, length: number): Promise<Buffer> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: `bytes=0-${Math.max(0, length - 1)}`,
        }),
      );
      const body = result.Body;
      if (!body) return Buffer.alloc(0);
      return Buffer.from(await body.transformToByteArray());
    } catch (cause) {
      if (isNotFound(cause)) return Buffer.alloc(0);
      throw new StorageUnavailableError('Could not read object contents', cause);
    }
  }

  /**
   * Downloads are always served as an attachment with a generic content type.
   *
   * Storage serves whatever it was given, and a stored `.html`, `.svg` or
   * anything else the browser is willing to render would otherwise execute in
   * the storage origin. Forcing `application/octet-stream` plus
   * `Content-Disposition: attachment` removes that class of stored XSS entirely,
   * at the cost of no in-browser preview — a trade this service makes knowingly.
   */
  async createDownloadUrl(input: CreateDownloadUrlInput): Promise<string> {
    try {
      return await getSignedUrl(
        this.signingClient,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          ResponseContentType: 'application/octet-stream',
          ResponseContentDisposition: buildAttachmentDisposition(input.downloadFilename),
        }),
        { expiresIn: input.expiresInSeconds },
      );
    } catch (cause) {
      throw new StorageUnavailableError('Could not create a download URL', cause);
    }
  }

  /**
   * Inline delivery, for previews only.
   *
   * The content type is the one the server established by reading the file's
   * bytes, never the one a client claimed. The service layer additionally
   * restricts this to raster formats, so what a browser receives here is
   * something it can only decode into pixels.
   */
  async createPreviewUrl(input: CreatePreviewUrlInput): Promise<string> {
    try {
      return await getSignedUrl(
        this.signingClient,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: input.key,
          ResponseContentType: input.contentType,
          ResponseContentDisposition: 'inline',
          // Previews are fetched repeatedly as a grid scrolls. The URL itself
          // expires in a minute, so a private cache for that window costs
          // nothing and saves a round trip per thumbnail.
          ResponseCacheControl: 'private, max-age=60',
        }),
        { expiresIn: input.expiresInSeconds },
      );
    } catch (cause) {
      throw new StorageUnavailableError('Could not create a preview URL', cause);
    }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (cause) {
      // S3 delete is idempotent; a missing object is a successful outcome.
      if (isNotFound(cause)) return;
      throw new StorageUnavailableError('Could not delete object', cause);
    }
  }

  async healthCheck(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (cause) {
      throw new StorageUnavailableError('Storage bucket is not reachable', cause);
    }
  }
}

function isNotFound(error: unknown): boolean {
  if (error instanceof NotFound) return true;
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return candidate.name === 'NoSuchKey' || candidate.$metadata?.httpStatusCode === 404;
}
