import { Router } from 'express';
import {
  createFolderRequestSchema,
  folderIdParamsSchema,
  listFoldersQuerySchema,
  updateFolderRequestSchema,
  createShareRequestSchema,
} from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import {
  requireJsonAcceptable,
  useMethodNotAllowed,
} from '../../middleware/content-negotiation.js';
import { SharesController } from '../shares/shares.controller.js';
import { SharesService } from '../shares/shares.service.js';
import { FoldersController } from './folders.controller.js';
import { FoldersService } from './folders.service.js';

export function createFoldersRouter(): Router {
  const router = Router();
  const controller = new FoldersController(new FoldersService(prisma));
  const sharesController = new SharesController(new SharesService(prisma));

  // Every route here is scoped to the caller's own tree.
  router.use(requireAuth);
  router.use(requireJsonAcceptable);

  router.get('/', validate({ query: listFoldersQuerySchema }), controller.contents);
  router.post('/', validate({ body: createFolderRequestSchema }), controller.create);

  router.patch(
    '/:folderId',
    validate({ params: folderIdParamsSchema, body: updateFolderRequestSchema }),
    controller.update,
  );
  router.delete('/:folderId', validate({ params: folderIdParamsSchema }), controller.remove);

  // Sharing a folder shares everything beneath it. Same shape as a file share,
  // and the same route under the thing being shared.
  router.post(
    '/:folderId/shares',
    validate({ params: folderIdParamsSchema, body: createShareRequestSchema }),
    sharesController.shareFolder,
  );

  useMethodNotAllowed(router);

  return router;
}
