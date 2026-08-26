import type { Request, Response } from 'express';
import {
  completeUploadRequestSchema,
  createUploadRequestSchema,
  listFilesQuerySchema,
  updateFileRequestSchema,
} from '@sfs/contracts';
import { body, params, query } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import { fileIdParamsSchema } from './files.schemas.js';
import type { FilesService } from './files.service.js';

export class FilesController {
  constructor(private readonly service: FilesService) {}

  createUpload = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const result = await this.service.createUpload(user.id, body(req, createUploadRequestSchema));

    // 201 with the address of what was created, which is what the status is
    // for: the reservation exists now, even though its bytes do not yet.
    res.setHeader('Location', result.file.links.self.href);
    res.status(201).json(result);
  };

  completeUpload = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    const file = await this.service.completeUpload(
      user.id,
      fileId,
      body(req, completeUploadRequestSchema),
    );
    res.status(200).json(file);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    res.status(200).json(await this.service.list(user.id, query(req, listFilesQuerySchema)));
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    res.status(200).json(await this.service.get(user.id, fileId));
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    const file = await this.service.update(user.id, fileId, body(req, updateFileRequestSchema));
    res.status(200).json(file);
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    await this.service.remove(user.id, fileId);
    res.status(204).send();
  };

  /**
   * Redirects to a short-lived storage URL instead of streaming the bytes.
   *
   * Proxying a 100 MB download would tie up a Node process for the duration of
   * a transfer it adds nothing to. The redirect keeps the authorisation decision
   * here — where the session is known — while the bytes travel over a path built
   * for them.
   *
   * `no-store` matters: the redirect target is a signed, expiring credential and
   * must not be retained by any cache along the way.
   */
  download = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    const { url } = await this.service.createDownloadUrl(user.id, fileId);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, url);
  };

  /**
   * A URL for an <img> tag, for raster images only.
   *
   * Kept separate from the download routes so that inline delivery is something
   * a caller has to ask for by name. Anything not previewable answers 415 and
   * the client falls back to a glyph.
   */
  previewUrl = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    const payload = await this.service.createPreviewUrl(user.id, fileId);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(payload);
  };

  /**
   * The same signed URL, returned as JSON.
   *
   * The redirect above is right for anything that can set a header — curl, a
   * CLI, a server-side integration. A browser cannot: `window.location` and an
   * anchor both navigate without the `Authorization` header, so a single-page
   * client has to fetch the URL with its token and then send the browser to it.
   * Both routes share one service call, so there is one authorisation rule.
   */
  downloadUrl = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const { fileId } = params(req, fileIdParamsSchema);
    const payload = await this.service.createDownloadUrl(user.id, fileId);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(payload);
  };
}
