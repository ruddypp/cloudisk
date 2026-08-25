import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { getStorage } from '../../lib/storage/index.js';

/**
 * Liveness and readiness are separate on purpose.
 *
 * Liveness answers "is this process working"; a failure means restart me.
 * Readiness answers "can this process serve traffic"; a failure means route
 * around me until my dependencies come back. Collapsing them into one endpoint
 * makes an orchestrator restart a healthy process because a database blipped.
 */
export function createHealthRouter(): Router {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.status(200).json({ status: 'ok', uptimeSeconds: Math.floor(process.uptime()) });
  });

  router.get('/readyz', async (_req, res) => {
    const checks = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      getStorage().healthCheck(),
    ]);

    const [database, storage] = checks;
    const detail = {
      database: database?.status === 'fulfilled' ? 'ok' : 'unavailable',
      storage: storage?.status === 'fulfilled' ? 'ok' : 'unavailable',
    };
    const ready = detail.database === 'ok' && detail.storage === 'ok';

    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks: detail });
  });

  return router;
}
