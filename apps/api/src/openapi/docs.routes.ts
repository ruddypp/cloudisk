import { Router } from 'express';
import { buildOpenApiDocument } from './document.js';

/**
 * Serves the OpenAPI document as JSON.
 *
 * No bundled documentation UI: every option loads scripts and fonts from a CDN,
 * which this API's own Content-Security-Policy forbids for good reason. The
 * document is standard, so any viewer — Swagger UI, Redoc, Postman, Insomnia,
 * Bruno — renders it. The README says how.
 */
export function createDocsRouter(): Router {
  const router = Router();

  // Built once; it is derived from schemas and configuration, both fixed at boot.
  const document = buildOpenApiDocument();

  router.get('/', (_req, res) => {
    res.status(200).json(document);
  });

  return router;
}
