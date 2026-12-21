import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { isDbUp } from './config/db.js';
import type { Env } from './config/env.js';
import { requireAuth, requirePermission } from './middleware/auth.js';
import { errorHandler, unknownRoute } from './middleware/errors.js';
import { requestLog } from './middleware/logging.js';
import { backupRoutes } from './routes/backup.js';
import { auditLogRoutes } from './routes/auditLogs.js';
import { authRoutes } from './routes/auth.js';
import { categoryRoutes } from './routes/categories.js';
import { customerRoutes } from './routes/customers.js';
import { productRoutes } from './routes/products.js';
import { purchaseRoutes } from './routes/purchases.js';
import { reportRoutes } from './routes/reports.js';
import { returnRoutes } from './routes/returns.js';
import { saleRoutes } from './routes/sales.js';
import { settingsRoutes } from './routes/settings.js';
import { adjustmentRoutes, movementRoutes } from './routes/stock.js';
import { supplierRoutes } from './routes/suppliers.js';
import { userRoutes } from './routes/users.js';
import { whatsappStatusRoutes, whatsappWebhookRoutes } from './routes/whatsapp.js';
import { whatsappClient, whatsappConfig, type FetchLike } from './services/whatsapp.js';

/** Swappable outside services, so tests never call Meta. */
export interface AppDeps {
  fetch?: FetchLike;
}

export function createApp(env: Env, deps: AppDeps = {}) {
  const app = express();
  const whatsapp = whatsappConfig(env);
  const whatsappSender = whatsapp && { config: whatsapp, client: whatsappClient(whatsapp, deps.fetch) };
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestLog(env.LOG_REQUESTS ? env.LOG_REQUESTS === '1' : env.NODE_ENV === 'production'));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // HTTPS is enforced by the host (with HSTS below); upgrading here
          // would break testing over plain http on the shop's Wi-Fi.
          upgradeInsecureRequests: null,
          // PDFs are downloaded as blob: links.
          'img-src': ["'self'", 'data:', 'blob:'],
        },
      },
    }),
  );
  app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()) }));
  // Before the JSON parser: Meta's signature covers the exact bytes it sent.
  app.use('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }), whatsappWebhookRoutes(whatsapp));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    const up = isDbUp();
    res.status(up ? 200 : 503).json({ status: up ? 'ok' : 'degraded', database: up ? 'up' : 'down' });
  });

  const auth = requireAuth(env);
  app.use('/api/auth', authRoutes(env));
  app.use('/api/users', auth, requirePermission('users:manage'), userRoutes);
  app.use('/api/settings', auth, settingsRoutes);
  app.use('/api/categories', auth, categoryRoutes);
  app.use('/api/products', auth, productRoutes);
  app.use('/api/sales', auth, saleRoutes(env, whatsappSender));
  app.use('/api/whatsapp', auth, whatsappStatusRoutes(whatsapp));
  app.use('/api/customers', auth, customerRoutes(env));
  app.use('/api/suppliers', auth, supplierRoutes);
  app.use('/api/purchases', auth, purchaseRoutes);
  app.use('/api/stock-adjustments', auth, adjustmentRoutes);
  app.use('/api/stock-movements', auth, movementRoutes);
  app.use('/api/returns', auth, returnRoutes);
  app.use('/api/reports', auth, reportRoutes(env));
  app.use('/api/audit-logs', auth, requirePermission('audit:view'), auditLogRoutes);

  app.use('/api/backup', auth, backupRoutes(env));
  app.use('/api', unknownRoute);

  if (env.CLIENT_DIR) serveClient(app, path.resolve(env.CLIENT_DIR));

  app.use(unknownRoute);
  app.use(errorHandler);
  return app;
}

/** Serves the built web app. Any page address that is not a file gets index.html. */
function serveClient(app: express.Express, dir: string) {
  const index = path.join(dir, 'index.html');
  if (!existsSync(index)) throw new Error(`CLIENT_DIR has no index.html: ${dir}`);
  // File names under /assets change with every build, so they can be cached for good.
  app.use('/assets', express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y', index: false }));
  app.use('/assets', (_req, res) => {
    res.status(404).end();
  });
  app.use(express.static(dir, { index: false }));
  app.get(/.*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
}
