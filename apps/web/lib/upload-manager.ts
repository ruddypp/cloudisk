import {
  MAX_FILE_SIZE_BYTES,
  extensionOf,
  isAllowedMimeType,
  BLOCKED_FILE_EXTENSIONS,
  type CreateUploadResponse,
  type FileResource,
  type FileVisibility,
} from '@sfs/contracts';
import { ApiError, apiRequest } from './api-client';

/**
 * Drives the three-step upload from the browser.
 *
 *   1. Ask the API to reserve the file and issue a presigned ticket.
 *   2. POST the bytes straight to object storage.
 *   3. Tell the API the object has landed, so it can inspect and publish it.
 *
 * Step 2 uses XMLHttpRequest rather than fetch. It is the only API in the
 * browser that reports how many bytes of a request body have gone out, which is
 * what a progress bar for a 100 MB file needs; `fetch` request streams are not
 * supported widely enough to rely on. Everything else here is fetch.
 */

/** The phase names a person sees, in order. */
export const UPLOAD_PHASES = ['reserving', 'transferring', 'verifying'] as const;
export type UploadPhase = (typeof UPLOAD_PHASES)[number];

export type UploadStatus = UploadPhase | 'done' | 'failed' | 'cancelled';

export interface UploadTask {
  id: string;
  filename: string;
  size: number;
  contentType: string;
  status: UploadStatus;
  /** 0–100, meaningful only while transferring. */
  progress: number;
  error: string | null;
  /** Present once the API has published the file. */
  result: FileResource | null;
}

/** How many files move at once. Enough to saturate a link, few enough to stay ordered. */
const MAX_CONCURRENT_UPLOADS = 3;

export interface RejectedFile {
  filename: string;
  reason: string;
}

/**
 * Client-side checks, run before anything is sent.
 *
 * These exist for speed of feedback, not for safety: the API re-validates every
 * one of them, and the presigned policy makes the size limit something object
 * storage enforces itself. Telling someone their file is too large before a
 * 100 MB upload rather than after is simply a better use of their time.
 */
export function screenFile(file: File): RejectedFile | null {
  if (file.size < 1) {
    return { filename: file.name, reason: 'The file is empty.' };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      filename: file.name,
      reason: `Larger than the ${Math.floor(MAX_FILE_SIZE_BYTES / 1024 / 1024)} MB limit.`,
    };
  }
  if ((BLOCKED_FILE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name))) {
    return { filename: file.name, reason: 'This kind of file cannot be stored here.' };
  }
  // Browsers leave `type` empty for extensions they do not recognise.
  if (!file.type || !isAllowedMimeType(file.type)) {
    return { filename: file.name, reason: 'This file type is not supported.' };
  }
  return null;
}

interface UploadHandle {
  task: UploadTask;
  abort: () => void;
}

export interface UploadManagerCallbacks {
  onChange: (tasks: UploadTask[]) => void;
  /** Fired once per file, as soon as the API confirms it. */
  onCompleted: (file: FileResource) => void;
}

/**
 * Where the three steps of an upload are addressed.
 *
 * The same queue serves the owner's dashboard and a shared folder someone
 * opened with a link and no account. Only the two URLs differ — the reservation
 * and the confirmation — and the transfer in between goes straight to storage
 * either way. Parameterising this rather than writing a second manager is what
 * keeps concurrency, cancellation, progress and retry identical on both.
 */
export interface UploadEndpoints {
  reserve: string;
  complete: (fileId: string) => string;
  /** False for a share link, which carries no session at all. */
  authenticated: boolean;
}

const OWNER_ENDPOINTS: UploadEndpoints = {
  reserve: '/api/v1/files/uploads',
  complete: (fileId) => `/api/v1/files/${fileId}/complete`,
  authenticated: true,
};

/** The same three steps, addressed through a share token. */
export function shareEndpoints(token: string): UploadEndpoints {
  return {
    reserve: `/api/v1/shares/${token}/uploads`,
    complete: (fileId) => `/api/v1/shares/${token}/files/${fileId}/complete`,
    authenticated: false,
  };
}

export class UploadManager {
  private readonly handles = new Map<string, UploadHandle>();
  private sequence = 0;

  /**
   * A FIFO semaphore, so uploads start in the order they were dropped rather
   * than in whatever order timers happen to fire.
   */
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly callbacks: UploadManagerCallbacks,
    private readonly endpoints: UploadEndpoints = OWNER_ENDPOINTS,
  ) {}

  enqueue(files: File[], visibility: FileVisibility, folderId?: string): void {
    for (const file of files) {
      this.sequence += 1;
      const id = `upload-${this.sequence}`;

      this.handles.set(id, {
        task: {
          id,
          filename: file.name,
          size: file.size,
          contentType: file.type,
          status: 'reserving',
          progress: 0,
          error: null,
          result: null,
        },
        abort: () => undefined,
      });

      void this.run(id, file, visibility, folderId);
    }
    this.emit();
  }

  cancel(id: string): void {
    const handle = this.handles.get(id);
    if (!handle) return;

    handle.abort();
    this.update(id, { status: 'cancelled', error: 'Cancelled.' });
  }

  /** Drops finished rows once the user has seen them. */
  dismiss(id: string): void {
    this.handles.delete(id);
    this.emit();
  }

  dismissSettled(): void {
    for (const [id, handle] of this.handles) {
      if (
        handle.task.status !== 'reserving' &&
        handle.task.status !== 'transferring' &&
        handle.task.status !== 'verifying'
      ) {
        this.handles.delete(id);
      }
    }
    this.emit();
  }

  private async run(
    id: string,
    file: File,
    visibility: FileVisibility,
    folderId?: string,
  ): Promise<void> {
    await this.acquireSlot();

    // The queue may have been long enough that the user gave up on this one.
    if (this.handles.get(id)?.task.status === 'cancelled') {
      this.releaseSlot();
      return;
    }

    try {
      const ticket = await apiRequest<CreateUploadResponse>(this.endpoints.reserve, {
        method: 'POST',
        authenticated: this.endpoints.authenticated,
        body: {
          filename: file.name,
          contentType: file.type,
          size: file.size,
          visibility,
          ...(folderId ? { folderId } : {}),
        },
      });

      this.update(id, { status: 'transferring', progress: 0 });
      await this.transfer(id, ticket, file);

      if (this.handles.get(id)?.task.status === 'cancelled') {
        return;
      }

      this.update(id, { status: 'verifying', progress: 100 });

      const published = await apiRequest<FileResource>(
        this.endpoints.complete(ticket.file.id),
        { method: 'POST', authenticated: this.endpoints.authenticated, body: {} },
      );

      this.update(id, { status: 'done', result: published });
      this.callbacks.onCompleted(published);
    } catch (error) {
      if (this.handles.get(id)?.task.status === 'cancelled') return;
      this.update(id, { status: 'failed', error: describeUploadFailure(error) });
    } finally {
      this.releaseSlot();
      this.emit();
    }
  }

  /** Sends the bytes to object storage, reporting progress as they go. */
  private transfer(id: string, ticket: CreateUploadResponse, file: File): Promise<void> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      // The signed policy fields must precede the file part; S3 ignores
      // anything that arrives after it.
      for (const [field, value] of Object.entries(ticket.upload.fields)) {
        form.append(field, value);
      }
      form.append(ticket.upload.fileFieldName, file);

      const request = new XMLHttpRequest();
      request.open('POST', ticket.upload.url, true);

      request.upload.addEventListener('progress', (event) => {
        if (!event.lengthComputable) return;
        this.update(id, { progress: Math.round((event.loaded / event.total) * 100) });
      });

      request.addEventListener('load', () => {
        if (request.status >= 200 && request.status < 300) {
          resolve();
          return;
        }
        reject(new StorageRejection(request.status, request.responseText));
      });

      request.addEventListener('error', () => {
        reject(new StorageRejection(0, ''));
      });

      request.addEventListener('abort', () => {
        resolve();
      });

      const handle = this.handles.get(id);
      if (handle) handle.abort = () => request.abort();

      request.send(form);
    });
  }

  private acquireSlot(): Promise<void> {
    if (this.active < MAX_CONCURRENT_UPLOADS) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiting.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.active -= 1;
    this.waiting.shift()?.();
  }

  private update(id: string, patch: Partial<UploadTask>): void {
    const handle = this.handles.get(id);
    if (!handle) return;
    // Cancellation is final: a progress event still in flight must not revive
    // a row the user has already dismissed.
    if (handle.task.status === 'cancelled' && patch.status !== undefined) return;
    handle.task = { ...handle.task, ...patch };
    this.emit();
  }

  private emit(): void {
    this.callbacks.onChange([...this.handles.values()].map((handle) => ({ ...handle.task })));
  }
}

/** Object storage answers in XML, not in the API's error envelope. */
class StorageRejection extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super('Storage rejected the upload');
  }
}

function describeUploadFailure(error: unknown): string {
  if (error instanceof StorageRejection) {
    if (error.status === 0) return 'The connection dropped while transferring. Try again.';
    if (/EntityTooLarge/.test(error.body)) return 'The file is larger than the upload allowed.';
    if (/ExpiredToken|AccessDenied/.test(error.body)) {
      return 'The upload window expired. Try again.';
    }
    return 'Storage rejected the upload. Try again.';
  }

  if (error instanceof ApiError) {
    switch (error.code) {
      case 'QUOTA_EXCEEDED':
        return 'Not enough space left. Delete something first.';
      case 'FILE_TYPE_MISMATCH':
        return 'The contents do not match the file type. Nothing was stored.';
      case 'FILE_TOO_LARGE':
        return 'The file is larger than the limit.';
      case 'FILE_EMPTY':
        return 'The file is empty.';
      case 'UPLOAD_INCOMPLETE':
        return 'The upload did not finish. Try again.';
      default:
        return error.message;
    }
  }

  return 'The upload failed. Try again.';
}
