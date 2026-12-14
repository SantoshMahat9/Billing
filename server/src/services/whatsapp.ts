// Sending bills through Meta's official WhatsApp Cloud API.
// Docs: developers.facebook.com/documentation/business-messaging/whatsapp
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env.js';

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  templateName: string;
  languages: { en: string; hi: string };
  apiVersion: string;
  appSecret?: string;
  verifyToken?: string;
}

/** Null when automatic sending is not set up; the app then offers only the manual way. */
export function whatsappConfig(env: Env): WhatsAppConfig | null {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_TEMPLATE_NAME) return null;
  return {
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    templateName: env.WHATSAPP_TEMPLATE_NAME,
    languages: { en: env.WHATSAPP_TEMPLATE_LANG_EN, hi: env.WHATSAPP_TEMPLATE_LANG_HI },
    apiVersion: env.WHATSAPP_API_VERSION,
    appSecret: env.WHATSAPP_APP_SECRET,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN,
  };
}

/** A refusal from Meta, or no answer at all (code null). */
export class WhatsAppApiError extends Error {
  constructor(
    public readonly code: number | null,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;

export type FetchLike = typeof fetch;

export interface InvoiceMessage {
  to: string;
  language: 'en' | 'hi';
  pdf: Buffer;
  fileName: string;
  /** Fills the template body {{1}}, {{2}} … in order. */
  bodyValues: string[];
}

export function whatsappClient(config: WhatsAppConfig, fetchImpl: FetchLike = fetch) {
  const base = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}`;

  async function call(path: string, body: FormData | object): Promise<Record<string, unknown>> {
    const json = !(body instanceof FormData);
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          ...(json && { 'Content-Type': 'application/json' }),
        },
        body: json ? JSON.stringify(body) : body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new WhatsAppApiError(null, 'WhatsApp could not be reached');
    }
    const data = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const error = data?.error;
      const details = error?.error_data?.details;
      throw new WhatsAppApiError(
        typeof error?.code === 'number' ? error.code : null,
        [error?.message ?? `WhatsApp answered ${response.status}`, details].filter(Boolean).join(': ').slice(0, 300),
      );
    }
    return data ?? {};
  }

  return {
    /** Uploads the PDF and sends it with the approved bill template. Returns Meta's message id. */
    async sendInvoice(message: InvoiceMessage): Promise<string> {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', 'application/pdf');
      form.append('file', new Blob([new Uint8Array(message.pdf)], { type: 'application/pdf' }), message.fileName);
      const upload = await call('/media', form);
      if (typeof upload.id !== 'string') throw new WhatsAppApiError(null, 'WhatsApp did not accept the PDF');

      const sent = await call('/messages', {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: `+${message.to}`,
        type: 'template',
        template: {
          name: config.templateName,
          language: { code: config.languages[message.language] },
          components: [
            {
              type: 'header',
              parameters: [{ type: 'document', document: { id: upload.id, filename: message.fileName } }],
            },
            {
              type: 'body',
              // Template values may not contain new lines or tabs.
              parameters: message.bodyValues.map((text) => ({ type: 'text', text: text.replace(/\s+/g, ' ').trim() || '-' })),
            },
          ],
        },
      });
      const id = (sent.messages as { id?: unknown }[] | undefined)?.[0]?.id;
      if (typeof id !== 'string') throw new WhatsAppApiError(null, 'WhatsApp did not return a message id');
      return id;
    },
  };
}

export type WhatsAppClient = ReturnType<typeof whatsappClient>;

/** Checks Meta's X-Hub-Signature-256 header: sha256=<HMAC-SHA256 of the raw body with the app secret>. */
export function validSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Constant-time comparison for the webhook verify token. */
export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
