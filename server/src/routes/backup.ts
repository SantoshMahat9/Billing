import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Router } from 'express';
import type { Env } from '../config/env.js';
import { requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';
import { backupFileName, backupLines } from '../services/backup.js';

// The owner can download the whole database from any device. Restoring is
// deliberately not possible from the app: it is done with `npm run restore`.
export function backupRoutes(env: Env) {
  const router = Router();
  router.use(requirePermission('backup:download'));

  router.get('/', async (req, res) => {
    await recordAudit(req, { action: 'backup.download' });
    res
      .type('application/gzip')
      .set('Content-Disposition', `attachment; filename="${backupFileName(new Date(), env.SHOP_TIMEZONE)}"`)
      .set('Cache-Control', 'no-store');
    await pipeline(Readable.from(backupLines()), createGzip(), res);
  });
  return router;
}
