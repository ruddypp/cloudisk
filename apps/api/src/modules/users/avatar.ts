import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import {
  AVATAR_MIME_TYPES,
  ERROR_CODES,
  MAX_AVATAR_BYTES,
  type AvatarMimeType,
} from '@sfs/contracts';
import { BadRequestError, PayloadTooLargeError, UnsupportedMediaTypeError } from '../../lib/errors.js';
import { getStorage } from '../../lib/storage/index.js';

/**
 * Avatars, held to the same rules as every other stored object.
 *
 * A profile picture is still a file someone else uploaded, so it gets the same
 * treatment: a server-generated key, an allowlist of three raster types, and a
 * decision based on the bytes rather than on the declared header. It is served
 * inline — that is the point of an avatar — which is exactly why the type is
 * confirmed before it is stored.
 */

/** How long an avatar URL handed to a browser stays valid. */
const AVATAR_URL_TTL_SECONDS = 60 * 60;

/** File extension per accepted type, and the mapping back. */
const AVATAR_EXTENSIONS: Record<AvatarMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const AVATAR_TYPE_BY_EXTENSION: Record<string, AvatarMimeType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * A fresh key per upload rather than one stable key per user.
 *
 * A replaced avatar must not be reachable from a presigned URL that was handed
 * out a minute ago, and must not be served from a cache keyed on the old
 * address. The extension carries the verified content type, which is what lets
 * the URL be signed later without another round trip to storage.
 */
export function avatarKeyFor(userId: string, contentType: AvatarMimeType): string {
  return `avatars/${userId}/${randomUUID()}.${AVATAR_EXTENSIONS[contentType]}`;
}

/** Presigned inline URL for an avatar, or null when the account has none. */
export async function avatarUrlFor(avatarKey: string | null): Promise<string | null> {
  if (!avatarKey) return null;

  const extension = avatarKey.split('.').pop() ?? '';
  // Established by reading the bytes at upload time and recorded in the key.
  // An unrecognised extension means a key this code did not write, and the
  // safe answer is no avatar rather than an unconstrained content type.
  const contentType = AVATAR_TYPE_BY_EXTENSION[extension];
  if (!contentType) return null;

  return getStorage().createPreviewUrl({
    key: avatarKey,
    expiresInSeconds: AVATAR_URL_TTL_SECONDS,
    contentType,
  });
}

/**
 * Confirms a submitted avatar is one of three raster image types.
 *
 * The declared content type is not consulted at all. `file-type` reads the
 * signature, and a mismatch is simply not stored — which is the same rule the
 * file upload path applies, stated once more here because this path does not go
 * through it.
 */
export async function inspectAvatar(body: Buffer): Promise<AvatarMimeType> {
  if (body.byteLength === 0) {
    throw new BadRequestError(ERROR_CODES.FILE_EMPTY, 'The image is empty');
  }

  if (body.byteLength > MAX_AVATAR_BYTES) {
    throw new PayloadTooLargeError(
      `An avatar may be at most ${Math.round(MAX_AVATAR_BYTES / 1024 / 1024)} MB`,
    );
  }

  const detected = await fileTypeFromBuffer(body);

  if (!detected || !isAvatarType(detected.mime)) {
    throw new UnsupportedMediaTypeError(
      ERROR_CODES.FILE_TYPE_NOT_ALLOWED,
      'An avatar must be a JPEG, PNG or WebP image',
    );
  }

  return detected.mime;
}

function isAvatarType(mime: string): mime is AvatarMimeType {
  return (AVATAR_MIME_TYPES as readonly string[]).includes(mime);
}
