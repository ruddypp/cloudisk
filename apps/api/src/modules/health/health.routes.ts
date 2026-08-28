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

  router.get('/readyz', async (req, res) => {
    const checks = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      getStorage().healthCheck(),
    ]);

    const [database, storage] = checks;

    /*
      The body names which dependency is down, because that is all a load
      balancer needs. The reason it is down goes to the log, because that is
      what an operator needs and it is the one place it can safely go: a
      readiness probe is unauthenticated, and "SignatureDoesNotMatch" or a
      resolved hostname would tell a stranger about our infrastructure.

      Without this the only signal anywhere is the word "unavailable", which
      cannot distinguish a wrong key from a wrong bucket name from a network
      that never came up.
    */
    for (const [name, result] of [
      ['database', database],
      ['storage', storage],
    ] as const) {
      if (result?.status === 'rejected') {
        req.log.error({ err: result.reason, dependency: name }, 'Readiness check failed');
      }
    }

    const detail = {
      database: database?.status === 'fulfilled' ? 'ok' : 'unavailable',
      storage: storage?.status === 'fulfilled' ? 'ok' : 'unavailable',
    };
    const ready = detail.database === 'ok' && detail.storage === 'ok';

    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks: detail });
  });

  return router;
}
