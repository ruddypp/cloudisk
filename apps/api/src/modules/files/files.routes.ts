import { Router } from 'express';
import {
  completeUploadRequestSchema,
  createUploadRequestSchema,
  listFilesQuerySchema,
  updateFileRequestSchema,
} from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { downloadRateLimit, uploadRateLimit } from '../../middleware/rate-limit.js';
import { requireJsonAcceptable, useMethodNotAllowed } from '../../middleware/content-negotiation.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { createShareRequestSchema, writeFileContentSchema } from '@sfs/contracts';
import { SharesController } from '../shares/shares.controller.js';
import { SharesService } from '../shares/shares.service.js';
import { fileIdParamsSchema } from './files.schemas.js';

export function createFilesRouter(): Router {
  const router = Router();
  const controller = new FilesController(new FilesService(prisma));
  const sharesController = new SharesController(new SharesService(prisma));

  // Applied once for the whole router: every route below operates on the
  // caller's own files, so there is no unauthenticated path to leave uncovered.
  router.use(requireAuth);

  /*
    The redirect route is declared before the Accept check, for the same reason
    as on the public share router: a browser following it states what it wants
    at the end of the redirect, not in the middle.
  */
  router.get(
    '/:fileId/download',
    downloadRateLimit,
    validate({ params: fileIdParamsSchema }),
    controller.download,
  );

  // Everything below answers with JSON.
  router.use(requireJsonAcceptable);

  router.post(
    '/uploads',
    uploadRateLimit,
    validate({ body: createUploadRequestSchema }),
    controller.createUpload,
  );

  router.post(
    '/:fileId/complete',
    validate({ params: fileIdParamsSchema, body: completeUploadRequestSchema }),
    controller.completeUpload,
  );

  router.get('/', validate({ query: listFilesQuerySchema }), controller.list);
  /*
    The trash is registered before `/:fileId`, or Express would read the word
    "trash" as a file id and answer 400 for a malformed uuid.
  */
  router.get('/trash', controller.trash);

  router.get('/:fileId', validate({ params: fileIdParamsSchema }), controller.get);

  // Opening a text file, and saving it again.
  router.get('/:fileId/content', validate({ params: fileIdParamsSchema }), controller.readContent);
  router.put(
    '/:fileId/content',
    validate({ params: fileIdParamsSchema, body: writeFileContentSchema }),
    controller.writeContent,
  );

  router.post('/:fileId/restore', validate({ params: fileIdParamsSchema }), controller.restore);
  router.delete('/:fileId/purge', validate({ params: fileIdParamsSchema }), controller.purge);
  router.get(
    '/:fileId/preview-url',
    validate({ params: fileIdParamsSchema }),
    controller.previewUrl,
  );
  router.get(
    '/:fileId/download-url',
    downloadRateLimit,
    validate({ params: fileIdParamsSchema }),
    controller.downloadUrl,
  );

  router.patch(
    '/:fileId',
    validate({ params: fileIdParamsSchema, body: updateFileRequestSchema }),
    controller.update,
  );

  router.delete('/:fileId', validate({ params: fileIdParamsSchema }), controller.remove);

  /*
    Sharing lives under the thing being shared. A link is not an independent
    resource a client should have to know how to construct — it is something
    you do to a file, and the file is where you look for it.
  */
  router.post(
    '/:fileId/shares',
    validate({ params: fileIdParamsSchema, body: createShareRequestSchema }),
    sharesController.shareFile,
  );

  // Registered last, so it sees this router's finished route table and can
  // answer 405 instead of 404 for a path addressed with the wrong method.
  useMethodNotAllowed(router);

  return router;
}
