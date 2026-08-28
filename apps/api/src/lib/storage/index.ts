import { ResilientStorageProvider } from './resilient.provider.js';
import { S3StorageProvider } from './s3.provider.js';
import type { StorageProvider } from './types.js';

export * from './types.js';
export { S3StorageProvider } from './s3.provider.js';
export { InMemoryStorageProvider } from './memory.provider.js';
export { buildAttachmentDisposition } from './content-disposition.js';
export { ResilientStorageProvider } from './resilient.provider.js';

/**
 * Single mutable binding for the provider in use.
 *
 * Modules import `getStorage()` rather than a concrete class, so the test-suite
 * can install the in-memory implementation once and every consumer follows.
 */
let provider: StorageProvider | null = null;

export function getStorage(): StorageProvider {
  provider ??= new ResilientStorageProvider(new S3StorageProvider());
  return provider;
}

/**
 * Installs a provider, wrapped like the real one.
 *
 * The wrapper is applied here rather than left to the caller, so the test-suite
 * exercises the same failure translation production uses — a fault injected in
 * a test surfaces as the status a user would actually receive.
 */
export function setStorage(next: StorageProvider): void {
  provider = next instanceof ResilientStorageProvider ? next : new ResilientStorageProvider(next);
}
