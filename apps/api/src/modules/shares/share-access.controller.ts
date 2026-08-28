import type { Request, Response } from 'express';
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
import { body, params, query } from '../../middleware/validate.js';
import type { ShareAccessService } from './share-access.service.js';

/**
 * HTTP adapter for the anonymous share routes.
 *
 * Every response here carries two headers, set in one place so a new route
 * cannot forget them: `no-store`, because a link can be revoked at any moment
 * and a cached 200 would keep a withdrawn file reachable, and a `noindex`
 * robots tag, because public links get pasted into chat apps and crawled.
 */
export class ShareAccessController {
  constructor(private readonly service: ShareAccessService) {}

  getSharedView = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const { folderId } = query(req, shareContentsQuerySchema);

    this.setPublicHeaders(res);
    res.status(200).json(await this.service.getSharedView(token, folderId));
  };

  report = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const acknowledgement = await this.service.reportFile(
      token,
      body(req, createAbuseReportSchema),
      req.ip,
    );

    // 201: a report is a resource that now exists. It has no address a reporter
    // may read back — the reference is for them to quote, not to fetch — so no
    // Location header is offered.
    res.status(201).json(acknowledgement);
  };

  // -- reading -------------------------------------------------------------

  preview = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const { url } = await this.service.createPreviewUrl(token);
    this.setPublicHeaders(res);
    res.redirect(302, url);
  };

  download = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const { url } = await this.service.createDownloadUrl(token);
    this.setPublicHeaders(res);
    res.redirect(302, url);
  };

  previewFile = async (req: Request, res: Response): Promise<void> => {
    const { token, fileId } = params(req, shareFileParamsSchema);
    const { url } = await this.service.createPreviewUrl(token, fileId);
    this.setPublicHeaders(res);
    res.redirect(302, url);
  };

  downloadFile = async (req: Request, res: Response): Promise<void> => {
    const { token, fileId } = params(req, shareFileParamsSchema);
    const { url } = await this.service.createDownloadUrl(token, fileId);
    this.setPublicHeaders(res);
    res.redirect(302, url);
  };

  // -- editing -------------------------------------------------------------

  createUpload = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    this.setPublicHeaders(res);
    res.status(201).json(await this.service.createUpload(token, body(req, createUploadRequestSchema)));
  };

  completeUpload = async (req: Request, res: Response): Promise<void> => {
    const { token, fileId } = params(req, shareFileParamsSchema);
    this.setPublicHeaders(res);
    res
      .status(200)
      .json(await this.service.completeUpload(token, fileId, body(req, completeUploadRequestSchema)));
  };

  renameFile = async (req: Request, res: Response): Promise<void> => {
    const { token, fileId } = params(req, shareFileParamsSchema);
    this.setPublicHeaders(res);
    res.status(200).json(await this.service.renameFile(token, fileId, body(req, updateFileRequestSchema)));
  };

  deleteFile = async (req: Request, res: Response): Promise<void> => {
    const { token, fileId } = params(req, shareFileParamsSchema);
    await this.service.deleteFile(token, fileId);
    res.status(204).send();
  };

  createFolder = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    this.setPublicHeaders(res);
    res.status(201).json(await this.service.createFolder(token, body(req, createFolderRequestSchema)));
  };

  renameFolder = async (req: Request, res: Response): Promise<void> => {
    const { token, folderId } = params(req, shareFolderParamsSchema);
    this.setPublicHeaders(res);
    res
      .status(200)
      .json(await this.service.renameFolder(token, folderId, body(req, updateFolderRequestSchema)));
  };

  deleteFolder = async (req: Request, res: Response): Promise<void> => {
    const { token, folderId } = params(req, shareFolderParamsSchema);
    await this.service.deleteFolder(token, folderId);
    res.status(204).send();
  };

  private setPublicHeaders(res: Response): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
}
