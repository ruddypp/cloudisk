import type { User } from '@prisma/client';
import type { PublicUser } from '@sfs/contracts';

/**
 * Converts a database row into the shape the API exposes.
 *
 * Every response goes through a mapper like this one, so a column added to the
 * schema — a password hash, an internal flag, a quota override — cannot leak
 * into a payload just because someone returned the record directly.
 */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
  };
}
