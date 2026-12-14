import { Router } from 'express';
import { applyStatusUpdates } from '../services/whatsappBills.js';
import { sameSecret, validSignature, type WhatsAppConfig } from '../services/whatsapp.js';

/** Tells the app whether automatic sending is set up. */
export function whatsappStatusRoutes(config: WhatsAppConfig | null) {
  const router = Router();
  router.get('/status', (_req, res) => {
    res.json({ enabled: config !== null, deliveryUpdates: Boolean(config?.appSecret && config.verifyToken) });
  });
  return router;
}

/**
 * Meta's webhook: delivery updates (sent, delivered, read, failed).
 * No sign-in; instead every update must carry Meta's signature made with the app secret.
 * Mounted before the JSON parser, because the signature covers the exact bytes received.
 */
export function whatsappWebhookRoutes(config: WhatsAppConfig | null) {
  const router = Router();
  const ready = Boolean(config?.appSecret && config.verifyToken);

  // Meta checks the address once when the webhook is set up.
  router.get('/', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (!ready) return void res.status(404).end();
    if (mode === 'subscribe' && typeof token === 'string' && sameSecret(token, config!.verifyToken!) && typeof challenge === 'string') {
      return void res.type('text/plain').send(challenge);
    }
    res.status(403).end();
  });

  router.post('/', async (req, res) => {
    if (!ready) return void res.status(404).end();
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!validSignature(raw, req.get('x-hub-signature-256'), config!.appSecret!)) {
      return void res.status(401).end();
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return void res.status(400).end();
    }
    await applyStatusUpdates(payload);
    // Meta resends anything that does not get a 200.
    res.sendStatus(200);
  });
  return router;
}
