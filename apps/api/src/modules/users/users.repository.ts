import type { FileVisibility, PrismaClient, User } from '@prisma/client';

/**
 * Every database access for the account itself.
 *
 * Like the other repositories here, the caller's id is a required argument on
 * every method rather than an optional filter — there is no way to express
 * "update a profile" without saying whose.
 */

export interface ProfileChanges {
  displayName?: string | null;
  defaultVisibility?: FileVisibility;
  defaultView?: string;
}

export class UsersRepository {
  constructor(private readonly db: PrismaClient) {}

  find(userId: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { id: userId } });
  }

  update(userId: string, data: ProfileChanges): Promise<User> {
    return this.db.user.update({ where: { id: userId }, data });
  }

  /** The key of the avatar currently on the account, before it is replaced. */
  async currentAvatarKey(userId: string): Promise<string | null> {
    const row = await this.db.user.findUnique({
      where: { id: userId },
      select: { avatarKey: true },
    });
    return row?.avatarKey ?? null;
  }

  setAvatarKey(userId: string, avatarKey: string | null): Promise<User> {
    return this.db.user.update({ where: { id: userId }, data: { avatarKey } });
  }

  /**
   * Changes the password and revokes every other session in one transaction.
   *
   * The two must land together: a password changed while the old sessions
   * survive is a change that did not take effect, and revoking sessions for a
   * password that was never written locks someone out of their own account.
   */
  async changePassword(
    userId: string,
    passwordHash: string,
    keepSessionId: string,
  ): Promise<void> {
    await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.db.session.updateMany({
        where: { userId, id: { not: keepSessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }
}
