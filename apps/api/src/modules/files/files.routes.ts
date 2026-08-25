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
import { uploadRateLimit } from '../../middleware/rate-limit.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { fileIdParamsSchema } from './files.schemas.js';

export function createFilesRouter(): Router {
  const router = Router();
  const controller = new FilesController(new FilesService(prisma));

  // Applied once for the whole router: every route below operates on the
  // caller's own files, so there is no unauthenticated path to leave uncovered.
  router.use(requireAuth);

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
  router.get('/:fileId', validate({ params: fileIdParamsSchema }), controller.get);
  router.get('/:fileId/download', validate({ params: fileIdParamsSchema }), controller.download);
  router.get(
    '/:fileId/preview-url',
    validate({ params: fileIdParamsSchema }),
    controller.previewUrl,
  );
  router.get(
    '/:fileId/download-url',
    validate({ params: fileIdParamsSchema }),
    controller.downloadUrl,
  );

  router.patch(
    '/:fileId',
    validate({ params: fileIdParamsSchema, body: updateFileRequestSchema }),
    controller.update,
  );

  router.delete('/:fileId', validate({ params: fileIdParamsSchema }), controller.remove);

  return router;
}
