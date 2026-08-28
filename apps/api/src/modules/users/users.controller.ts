import type { Request, Response } from 'express';
import type { PublicUser } from '@sfs/contracts';
import { changePasswordRequestSchema, updateProfileRequestSchema } from '@sfs/contracts';
import { body } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import type { UsersService } from './users.service.js';

/**
 * HTTP adapter for `UsersService`.
 *
 * Every handler addresses the caller's own account. There is no `:userId`
 * parameter to get wrong.
 */
export class UsersController {
  constructor(private readonly service: UsersService) {}

  updateProfile = async (req: Request, res: Response): Promise<void> => {
    const user = await this.service.updateProfile(
      currentUser(req).id,
      body(req, updateProfileRequestSchema),
    );
    const payload: PublicUser = user;
    res.status(200).json(payload);
  };

  /**
   * The avatar is sent as the raw request body rather than as multipart form
   * data. It is one small file and nothing else, so a parser that exists to
   * separate several parts has nothing to separate.
   */
  setAvatar = async (req: Request, res: Response): Promise<void> => {
    const payload: PublicUser = await this.service.setAvatar(
      currentUser(req).id,
      req.body as Buffer,
    );
    res.status(200).json(payload);
  };

  removeAvatar = async (req: Request, res: Response): Promise<void> => {
    const payload: PublicUser = await this.service.removeAvatar(currentUser(req).id);
    res.status(200).json(payload);
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const caller = currentUser(req);
    await this.service.changePassword(
      caller.id,
      caller.sessionId,
      body(req, changePasswordRequestSchema),
    );
    res.status(204).send();
  };
}
