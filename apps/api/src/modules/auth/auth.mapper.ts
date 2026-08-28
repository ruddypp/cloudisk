import type { User } from '@prisma/client';
import type { PublicUser } from '@sfs/contracts';
import { avatarUrlFor } from '../users/avatar.js';

/**
 * Converts a database row into the shape the API exposes.
 *
 * Every response goes through a mapper like this one, so a column added to the
 * schema — a password hash, an internal flag, a quota override — cannot leak
 * into a payload just because someone returned the record directly.
 *
 * Asynchronous because an avatar is addressed by a presigned URL that is minted
 * per response. Handing out a permanent address would mean a public bucket, and
 * nothing in this product is publicly readable except through a share token.
 */
export async function toPublicUser(user: User): Promise<PublicUser> {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: await avatarUrlFor(user.avatarKey),
    emailVerified: user.emailVerifiedAt !== null,
    preferences: {
      defaultVisibility: user.defaultVisibility,
      // Stored as a string column with a default, so an unrecognised value from
      // a future version degrades to the layout everyone starts with.
      defaultView: user.defaultView === 'list' ? 'list' : 'grid',
    },
    createdAt: user.createdAt.toISOString(),
  };
}
