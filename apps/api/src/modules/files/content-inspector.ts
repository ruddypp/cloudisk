import { fileTypeFromBuffer } from 'file-type';
import { isAllowedMimeType } from '@sfs/contracts';

/**
 * Decides what a stored object actually *is*, independent of what the client
 * said it was.
 *
 * The declared content type is an attacker-controlled string. It reaches the API
 * in a JSON body and reaches storage in a header, and neither of those is
 * evidence. The only evidence is the bytes, so they are read back after the
 * upload and inspected before the file is allowed to become READY.
 */

/** Enough for every signature `file-type` recognises. */
export const INSPECTION_PREFIX_BYTES = 4096;

/**
 * Types whose containers are indistinguishable from one another by signature
 * alone, so a detection inside a group counts as agreement with any member.
 *
 * OOXML and OpenDocument files are ZIP archives; whether a detector reports the
 * specific office type or the generic archive depends on how much of the central
 * directory landed in the prefix. Refusing the generic answer would reject valid
 * documents, so the group is treated as one.
 */
const EQUIVALENT_TYPE_GROUPS: readonly (readonly string[])[] = [
  [
    'application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
  ],
  ['application/xml', 'text/xml'],
  // Both are ISO base media containers; only the stream inside differs.
  ['video/mp4', 'audio/mp4', 'audio/x-m4a'],
  ['audio/mpeg', 'audio/mp3'],
  ['application/gzip', 'application/x-gzip'],
];

/**
 * Types with no signature at all. A detector returning "unknown" for these is
 * the expected outcome, not a failure — so they are verified differently, by
 * checking the bytes are plausibly text.
 */
const SIGNATURELESS_TEXT_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/xml',
]);

export type InspectionResult =
  { ok: true; contentType: string } | { ok: false; reason: string; detectedType: string | null };

function areEquivalent(a: string, b: string): boolean {
  if (a === b) return true;
  return EQUIVALENT_TYPE_GROUPS.some((group) => group.includes(a) && group.includes(b));
}

/**
 * Text files must not contain NUL bytes.
 *
 * It is a weak check by design — it cannot prove a file is text — but it is
 * enough to stop a binary payload being smuggled in under `text/plain`, which is
 * the one gap left by types that have no signature to verify.
 */
function looksLikeText(prefix: Buffer): boolean {
  return !prefix.includes(0x00);
}

export async function inspectContent(
  prefix: Buffer,
  declaredContentType: string,
): Promise<InspectionResult> {
  if (prefix.byteLength === 0) {
    return { ok: false, reason: 'The stored object is empty', detectedType: null };
  }

  const detected = await fileTypeFromBuffer(prefix);

  if (!detected) {
    if (SIGNATURELESS_TEXT_TYPES.has(declaredContentType) && looksLikeText(prefix)) {
      return { ok: true, contentType: declaredContentType };
    }
    return {
      ok: false,
      reason: `File contents do not match the declared type "${declaredContentType}"`,
      detectedType: null,
    };
  }

  // A recognised type that this service does not accept is rejected even when it
  // matches what was declared — the declaration is not what makes it allowed.
  if (!isAllowedMimeType(detected.mime)) {
    return {
      ok: false,
      reason: `Files of type "${detected.mime}" are not supported`,
      detectedType: detected.mime,
    };
  }

  if (!areEquivalent(detected.mime, declaredContentType)) {
    return {
      ok: false,
      reason: `File contents are "${detected.mime}" but were declared as "${declaredContentType}"`,
      detectedType: detected.mime,
    };
  }

  // The detected type is recorded, not the declared one: it is the only one
  // backed by evidence, and it is what later drives download handling.
  return { ok: true, contentType: detected.mime };
}
