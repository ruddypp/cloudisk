import type { Request, Response } from 'express';
import type { ShareResource } from '@sfs/contracts';
import { createShareRequestSchema, updateShareRequestSchema } from '@sfs/contracts';
import { folderIdParamsSchema, shareIdParamsSchema } from '@sfs/contracts';
import { body, params } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import { fileIdParamsSchema } from '../files/files.schemas.js';
import type { SharesService } from './shares.service.js';

/** HTTP adapter for the owner's side of sharing. */
export class SharesController {
  constructor(private readonly service: SharesService) {}

  shareFile = async (req: Request, res: Response): Promise<void> => {
    const { fileId } = params(req, fileIdParamsSchema);
    const share = await this.service.shareFile(
      currentUser(req).id,
      fileId,
      body(req, createShareRequestSchema),
    );

    this.respond(res, share);
  };

  shareFolder = async (req: Request, res: Response): Promise<void> => {
    const { folderId } = params(req, folderIdParamsSchema);
    const share = await this.service.shareFolder(
      currentUser(req).id,
      folderId,
      body(req, createShareRequestSchema),
    );

    this.respond(res, share);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { shareId } = params(req, shareIdParamsSchema);
    const share = await this.service.update(
      currentUser(req).id,
      shareId,
      body(req, updateShareRequestSchema),
    );

    res.status(200).json(share);
  };

  revoke = async (req: Request, res: Response): Promise<void> => {
    const { shareId } = params(req, shareIdParamsSchema);
    await this.service.revoke(currentUser(req).id, shareId);
    res.status(204).send();
  };

  /**
   * 200 rather than 201, and no `Location`.
   *
   * Asking to share something that already has a link changes that link instead
   * of minting a second one, so this is not reliably a creation. The share's own
   * address is in the body.
   */
  private respond(res: Response, share: ShareResource): void {
    const payload: ShareResource = share;
    res.status(200).json(payload);
  }
}
