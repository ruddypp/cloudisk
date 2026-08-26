import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_SIZE_BYTES } from '@sfs/contracts';
import { UploadManager, screenFile, type UploadTask } from './upload-manager';
import { setAccessToken } from './api-client';

/**
 * The upload state machine.
 *
 * Three steps, a bounded queue, and a cancel that has to hold even when a
 * response for the cancelled file is already on its way back. None of that is
 * observable from a screenshot, and all of it is the difference between a
 * progress bar that tells the truth and one that lies.
 */

/** A File the browser would produce, without needing a browser. */
function fakeFile(name: string, type: string, size: number): File {
  return { name, type, size, slice: () => new Blob() } as unknown as File;
}

/**
 * A stand-in for the browser's XHR, since the real one is the only way to
 * observe request-body progress and does not exist under Node.
 */
class FakeXhr {
  static instances: FakeXhr[] = [];

  upload = { addEventListener: (event: string, handler: (e: ProgressEvent) => void) => {
    if (event === 'progress') this.onProgress = handler;
  } };

  status = 204;
  responseText = '';
  private listeners = new Map<string, () => void>();
  private onProgress: ((e: ProgressEvent) => void) | null = null;

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(): void {}
  send(): void {}

  addEventListener(event: string, handler: () => void): void {
    this.listeners.set(event, handler);
  }

  abort(): void {
    this.listeners.get('abort')?.();
  }

  // -- driven by the tests -------------------------------------------------

  emitProgress(loaded: number, total: number): void {
    this.onProgress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }

  finish(status = 204, body = ''): void {
    this.status = status;
    this.responseText = body;
    this.listeners.get('load')?.();
  }

  fail(): void {
    this.listeners.get('error')?.();
  }
}

/** Answers the two API calls the manager makes, in order, per file. */
function stubApi(overrides: { completeStatus?: number; completeBody?: unknown } = {}) {
  let ticketCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn((url: string | URL) => {
      const href = String(url);

      if (href.endsWith('/files/uploads')) {
        ticketCount += 1;
        return Promise.resolve({
          ok: true,
          status: 201,
          json: () =>
            Promise.resolve({
              file: { id: `file-${ticketCount}`, filename: 'x', status: 'PENDING' },
              upload: {
                method: 'POST',
                url: 'https://storage.example/bucket',
                fields: { key: `users/u/${ticketCount}`, 'Content-Type': 'image/png' },
                fileFieldName: 'file',
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                maxSizeBytes: 1024,
              },
            }),
        } as Response);
      }

      const status = overrides.completeStatus ?? 200;
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(overrides.completeBody ?? { id: 'file-1', status: 'READY' }),
      } as Response);
    }),
  );
}

/** Waits until the tasks reach a shape the test is looking for. */
async function until(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

let tasks: UploadTask[] = [];
let completed: unknown[] = [];

function makeManager(): UploadManager {
  tasks = [];
  completed = [];
  return new UploadManager({
    onChange: (next) => {
      tasks = next;
    },
    onCompleted: (file) => {
      completed.push(file);
    },
  });
}

beforeEach(() => {
  FakeXhr.instances = [];
  setAccessToken('token');
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal('FormData', class {
    append(): void {}
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('screening a file before anything is sent', () => {
  it('rejects an empty file', () => {
    expect(screenFile(fakeFile('empty.png', 'image/png', 0))?.reason).toContain('empty');
  });

  it('rejects a file past the maximum', () => {
    const problem = screenFile(fakeFile('huge.png', 'image/png', MAX_FILE_SIZE_BYTES + 1));
    expect(problem?.reason).toContain('limit');
  });

  it('rejects an extension the service will not store', () => {
    expect(screenFile(fakeFile('run.sh', 'text/plain', 10))).not.toBeNull();
  });

  it('rejects a type outside the allowlist', () => {
    expect(screenFile(fakeFile('installer.exe', 'application/x-msdownload', 10))).not.toBeNull();
  });

  it('rejects a file the browser could not type at all', () => {
    // Browsers leave `type` empty for extensions they do not recognise.
    expect(screenFile(fakeFile('mystery', '', 10))).not.toBeNull();
  });

  it('accepts an ordinary image', () => {
    expect(screenFile(fakeFile('holiday.png', 'image/png', 2048))).toBeNull();
  });

  it('names the file it refused, so the message can point at it', () => {
    expect(screenFile(fakeFile('run.sh', 'text/plain', 10))?.filename).toBe('run.sh');
  });
});

describe('the three phases of an upload', () => {
  it('moves through reserve, transfer and verify, then reports the file', async () => {
    stubApi();
    const manager = makeManager();

    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');
    expect(tasks[0]?.status).toBe('reserving');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    expect(tasks[0]?.status).toBe('transferring');

    FakeXhr.instances[0]!.emitProgress(512, 1024);
    await until(() => tasks[0]?.progress === 50, 'progress to be reported');

    FakeXhr.instances[0]!.finish();
    await until(() => tasks[0]?.status === 'done', 'the upload to finish');

    expect(completed).toHaveLength(1);
  });

  it('reports progress as a percentage of the whole file', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1000)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    FakeXhr.instances[0]!.emitProgress(250, 1000);
    await until(() => tasks[0]?.progress === 25, '25%');

    FakeXhr.instances[0]!.emitProgress(999, 1000);
    await until(() => tasks[0]?.progress === 100, '100%');
  });
});

describe('the concurrency limit', () => {
  it('starts three transfers and holds the rest back', async () => {
    stubApi();
    const manager = makeManager();

    manager.enqueue(
      Array.from({ length: 5 }, (_, i) => fakeFile(`f${i}.png`, 'image/png', 1024)),
      'PRIVATE',
    );

    await until(() => FakeXhr.instances.length === 3, 'three transfers to start');
    // Give the queue a chance to misbehave before asserting it did not.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(FakeXhr.instances).toHaveLength(3);

    FakeXhr.instances[0]!.finish();
    await until(() => FakeXhr.instances.length === 4, 'the fourth to be released');
  });

  it('eventually uploads every file it was given', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue(
      Array.from({ length: 5 }, (_, i) => fakeFile(`f${i}.png`, 'image/png', 1024)),
      'PRIVATE',
    );

    for (let finished = 0; finished < 5; finished += 1) {
      await until(() => FakeXhr.instances.length > finished, `transfer ${finished}`);
      FakeXhr.instances[finished]!.finish();
    }

    await until(() => completed.length === 5, 'all five to complete');
  });
});

describe('cancelling', () => {
  it('stops the task and does not report it as uploaded', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    manager.cancel(tasks[0]!.id);

    await until(() => tasks[0]?.status === 'cancelled', 'the task to be cancelled');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(completed).toHaveLength(0);
  });

  it('stays cancelled even if a late progress event arrives', async () => {
    // The XHR is already in flight when cancel is called, so an event can still
    // land afterwards. It must not resurrect the row the user dismissed.
    stubApi();
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    manager.cancel(tasks[0]!.id);
    FakeXhr.instances[0]!.emitProgress(900, 1024);

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(tasks[0]?.status).toBe('cancelled');
  });
});

describe('when something goes wrong', () => {
  it('explains a size rejection from storage in the user’s terms', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    FakeXhr.instances[0]!.finish(400, '<Error><Code>EntityTooLarge</Code></Error>');

    await until(() => tasks[0]?.status === 'failed', 'the task to fail');
    expect(tasks[0]?.error).toContain('larger');
  });

  it('explains a dropped connection', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    FakeXhr.instances[0]!.fail();

    await until(() => tasks[0]?.status === 'failed', 'the task to fail');
    expect(tasks[0]?.error).toContain('connection');
  });

  it('turns a quota refusal into an instruction rather than a code', async () => {
    stubApi({
      completeStatus: 409,
      completeBody: {
        error: { code: 'QUOTA_EXCEEDED', message: 'would exceed quota', requestId: 'r' },
      },
    });
    const manager = makeManager();
    manager.enqueue([fakeFile('holiday.png', 'image/png', 1024)], 'PRIVATE');

    await until(() => FakeXhr.instances.length === 1, 'the transfer to start');
    FakeXhr.instances[0]!.finish();

    await until(() => tasks[0]?.status === 'failed', 'the task to fail');
    expect(tasks[0]?.error).toContain('Delete something');
  });

  it('does not hold the queue when one file fails', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue(
      [fakeFile('a.png', 'image/png', 1024), fakeFile('b.png', 'image/png', 1024)],
      'PRIVATE',
    );

    await until(() => FakeXhr.instances.length === 2, 'both transfers to start');
    FakeXhr.instances[0]!.fail();
    FakeXhr.instances[1]!.finish();

    await until(() => completed.length === 1, 'the healthy one to finish');
    expect(tasks.filter((task) => task.status === 'failed')).toHaveLength(1);
  });
});

describe('clearing finished rows', () => {
  it('removes settled tasks and leaves running ones alone', async () => {
    stubApi();
    const manager = makeManager();
    manager.enqueue(
      [fakeFile('a.png', 'image/png', 1024), fakeFile('b.png', 'image/png', 1024)],
      'PRIVATE',
    );

    await until(() => FakeXhr.instances.length === 2, 'both to start');
    FakeXhr.instances[0]!.finish();
    await until(() => tasks.some((task) => task.status === 'done'), 'one to finish');

    manager.dismissSettled();
    expect(tasks.every((task) => task.status !== 'done')).toBe(true);
    expect(tasks).toHaveLength(1);
  });
});
