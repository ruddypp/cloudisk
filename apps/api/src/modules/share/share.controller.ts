import type { Request, Response } from 'express';
import { shareTokenParamsSchema } from '@sfs/contracts';
import { params } from '../../middleware/validate.js';
import type { ShareService } from './share.service.js';

export class ShareController {
  constructor(private readonly service: ShareService) {}

  getSharedFile = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const file = await this.service.getSharedFile(token);

    // A share link's target can be revoked at any moment, so responses about it
    // are never cached; a stale 200 would keep a retracted file reachable.
    res.setHeader('Cache-Control', 'no-store');
    // Public links are pasted into chat apps and crawled. Nothing here should
    // end up in a search index.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.status(200).json(file);
  };

  preview = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const { url } = await this.service.createPreviewUrl(token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.redirect(302, url);
  };

  download = async (req: Request, res: Response): Promise<void> => {
    const { token } = params(req, shareTokenParamsSchema);
    const { url } = await this.service.createDownloadUrl(token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.redirect(302, url);
  };
}
