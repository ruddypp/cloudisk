import type { Request, Response } from 'express';
import {
  createFolderRequestSchema,
  folderIdParamsSchema,
  listFoldersQuerySchema,
  updateFolderRequestSchema,
} from '@sfs/contracts';
import { body, params, query } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import type { FoldersService } from './folders.service.js';

/** HTTP adapter for `FoldersService`. Moves values; decides nothing. */
export class FoldersController {
  constructor(private readonly service: FoldersService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const folder = await this.service.create(user.id, body(req, createFolderRequestSchema));

    res.setHeader('Location', `/api/v1/folders/${folder.id}`);
    res.status(201).json(folder);
  };

  /**
   * What is in one place in the tree: the folder, the way in, and its folders.
   *
   * The files are a separate, paginated request. Bundling them would mean
   * either paginating this response as a whole — which makes the breadcrumb
   * arrive in pages — or returning an unbounded list.
   */
  contents = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { parentId } = query(req, listFoldersQuerySchema);
    res.status(200).json(await this.service.contentsOf(user.id, parentId));
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { folderId } = params(req, folderIdParamsSchema);
    res.status(200).json(await this.service.update(user.id, folderId, body(req, updateFolderRequestSchema)));
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { folderId } = params(req, folderIdParamsSchema);
    await this.service.remove(user.id, folderId);
    res.status(204).send();
  };
}
