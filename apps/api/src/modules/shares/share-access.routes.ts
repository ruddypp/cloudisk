import { Router } from 'express';
import {
  completeUploadRequestSchema,
  createAbuseReportSchema,
  createFolderRequestSchema,
  createUploadRequestSchema,
  shareContentsQuerySchema,
  shareFileParamsSchema,
  shareFolderParamsSchema,
  shareTokenParamsSchema,
  updateFileRequestSchema,
  updateFolderRequestSchema,
} from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import {
  abuseReportRateLimit,
  publicShareRateLimit,
  uploadRateLimit,
} from '../../middleware/rate-limit.js';
import { requireJsonAcceptable, useMethodNotAllowed } from '../../middleware/content-negotiation.js';
import { ShareAccessController } from './share-access.controller.js';
import { ShareAccessService } from './share-access.service.js';

/**
 * Unauthenticated routes. `requireAuth` is deliberately absent, which is exactly
 * why this router is kept in its own file: the public surface of the API is one
 * short, reviewable list rather than a property to be inferred from middleware
 * ordering elsewhere.
 *
 * The list is longer than it was, because a link can now carry the right to
 * write as well as to read. Every one of these routes resolves the token to a
 * share, and — for a folder — checks the named id against that folder's subtree
 * before anything happens. The role is checked in the service, not here: a rule
 * enforced by route ordering is a rule that a reordering can remove.
 */
export function createShareAccessRouter(): Router {
  const router = Router();
  const controller = new ShareAccessController(new ShareAccessService(prisma));

  router.use(publicShareRateLimit);

  /*
    The redirect routes come first and stay outside the Accept check. They are
    reached by an <img> tag and by a navigation, whose Accept headers describe
    the image or the file the browser wants — not the redirect it will be handed
    on the way there.
  */
  router.get('/:token/preview', validate({ params: shareTokenParamsSchema }), controller.preview);
  router.get('/:token/download', validate({ params: shareTokenParamsSchema }), controller.download);
  router.get(
    '/:token/files/:fileId/preview',
    validate({ params: shareFileParamsSchema }),
    controller.previewFile,
  );
  router.get(
    '/:token/files/:fileId/download',
    validate({ params: shareFileParamsSchema }),
    controller.downloadFile,
  );

  // Everything below answers with JSON.
  router.use(requireJsonAcceptable);

  router.get(
    '/:token',
    validate({ params: shareTokenParamsSchema, query: shareContentsQuerySchema }),
    controller.getSharedView,
  );

  // -- writing, for links whose role permits it ----------------------------

  router.post(
    '/:token/uploads',
    uploadRateLimit,
    validate({ params: shareTokenParamsSchema, body: createUploadRequestSchema }),
    controller.createUpload,
  );

  router.post(
    '/:token/files/:fileId/complete',
    uploadRateLimit,
    validate({ params: shareFileParamsSchema, body: completeUploadRequestSchema }),
    controller.completeUpload,
  );

  router.patch(
    '/:token/files/:fileId',
    validate({ params: shareFileParamsSchema, body: updateFileRequestSchema }),
    controller.renameFile,
  );

  router.delete(
    '/:token/files/:fileId',
    validate({ params: shareFileParamsSchema }),
    controller.deleteFile,
  );

  router.post(
    '/:token/folders',
    validate({ params: shareTokenParamsSchema, body: createFolderRequestSchema }),
    controller.createFolder,
  );

  router.patch(
    '/:token/folders/:folderId',
    validate({ params: shareFolderParamsSchema, body: updateFolderRequestSchema }),
    controller.renameFolder,
  );

  router.delete(
    '/:token/folders/:folderId',
    validate({ params: shareFolderParamsSchema }),
    controller.deleteFolder,
  );

  // Tighter than the rest of this router: a report costs a database write and
  // there is no legitimate reason to file them in bulk.
  router.post(
    '/:token/reports',
    abuseReportRateLimit,
    validate({ params: shareTokenParamsSchema, body: createAbuseReportSchema }),
    controller.report,
  );

  // Registered last, so it sees this router's finished route table and can
  // answer 405 instead of 404 for a path addressed with the wrong method.
  useMethodNotAllowed(router);

  return router;
}
