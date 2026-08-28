import type { PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  MAX_AVATAR_BYTES,
  type ChangePasswordRequest,
  type PublicUser,
  type UpdateProfileRequest,
} from '@sfs/contracts';
import { BadRequestError, UnauthorizedError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { getStorage } from '../../lib/storage/index.js';
import { toPublicUser } from '../auth/auth.mapper.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { avatarKeyFor, inspectAvatar } from './avatar.js';
import { UsersRepository } from './users.repository.js';

/**
 * Everything a person may change about their own account.
 *
 * There is no notion of "a user id passed in from outside" anywhere in this
 * file: every method takes the id of the authenticated caller, established by
 * the access token. The API exposes no route that names another account, so
 * there is nothing to confuse with one.
 */
export class UsersService {
  private readonly repository: UsersRepository;

  constructor(db: PrismaClient) {
    this.repository = new UsersRepository(db);
  }

  async updateProfile(userId: string, input: UpdateProfileRequest): Promise<PublicUser> {
    const user = await this.repository.update(userId, {
      // `undefined` leaves the column alone; `null` clears the name. Both are
      // meaningful here, which is why the contract distinguishes them.
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.preferences?.defaultVisibility
        ? { defaultVisibility: input.preferences.defaultVisibility }
        : {}),
      ...(input.preferences?.defaultView ? { defaultView: input.preferences.defaultView } : {}),
    });

    return toPublicUser(user);
  }

  /**
   * Replaces the avatar.
   *
   * The old object is deleted after the new key is committed, never before: if
   * the write fails, the account keeps the picture it had. A leftover object
   * costs a few kilobytes, a lost one costs the user something they chose.
   */
  async setAvatar(userId: string, body: Buffer): Promise<PublicUser> {
    const contentType = await inspectAvatar(body);
    const key = avatarKeyFor(userId, contentType);

    await getStorage().putSmallObject({
      key,
      body,
      contentType,
      maxSizeBytes: MAX_AVATAR_BYTES,
    });

    const previous = await this.repository.currentAvatarKey(userId);
    const user = await this.repository.setAvatarKey(userId, key);
    await this.discardObject(previous);

    return toPublicUser(user);
  }

  async removeAvatar(userId: string): Promise<PublicUser> {
    const previous = await this.repository.currentAvatarKey(userId);
    const user = await this.repository.setAvatarKey(userId, null);
    await this.discardObject(previous);

    return toPublicUser(user);
  }

  /**
   * Changes the password and ends every other session.
   *
   * Someone changing a password is often doing it because they believe somebody
   * else has it. Leaving the other sessions alive would make the act
   * ceremonial. The caller's own session survives, so they are not signed out
   * of the tab they are using.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    input: ChangePasswordRequest,
  ): Promise<void> {
    const user = await this.repository.find(userId);
    if (!user) {
      throw new UnauthorizedError(ERROR_CODES.UNAUTHENTICATED, 'Account no longer exists');
    }

    /*
      An account that only ever signed in with Google has no password to change.
      Said plainly, because this is the account's owner asking about their own
      account — there is nothing to withhold from them here.
    */
    if (!user.passwordHash) {
      throw new BadRequestError(
        ERROR_CODES.VALIDATION_ERROR,
        'This account signs in with Google and has no password',
      );
    }

    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new UnauthorizedError(
        ERROR_CODES.INVALID_CREDENTIALS,
        'That is not your current password',
      );
    }

    await this.repository.changePassword(
      userId,
      await hashPassword(input.newPassword),
      currentSessionId,
    );

    logger.info({ userId }, 'Password changed; other sessions revoked');
  }

  // -- internals ----------------------------------------------------------

  /**
   * Best-effort removal of a replaced avatar.
   *
   * The row already points somewhere else, so a storage failure here leaves an
   * orphan object rather than a broken account. Worth a log line, not worth
   * failing the request the user actually made.
   */
  private async discardObject(key: string | null): Promise<void> {
    if (!key) return;
    try {
      await getStorage().deleteObject(key);
    } catch (cause) {
      logger.warn({ key, err: cause }, 'Could not delete a replaced avatar');
    }
  }
}
