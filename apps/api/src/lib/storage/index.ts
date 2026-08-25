import { S3StorageProvider } from './s3.provider.js';
import type { StorageProvider } from './types.js';

export * from './types.js';
export { S3StorageProvider } from './s3.provider.js';
export { InMemoryStorageProvider } from './memory.provider.js';
export { buildAttachmentDisposition } from './content-disposition.js';

/**
 * Single mutable binding for the provider in use.
 *
 * Modules import `getStorage()` rather than a concrete class, so the test-suite
 * can install the in-memory implementation once and every consumer follows.
 */
let provider: StorageProvider | null = null;

export function getStorage(): StorageProvider {
  provider ??= new S3StorageProvider();
  return provider;
}

export function setStorage(next: StorageProvider): void {
  provider = next;
}
