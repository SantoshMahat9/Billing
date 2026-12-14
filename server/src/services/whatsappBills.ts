import mongoose from 'mongoose';
import { Customer } from '../models/Customer.js';
import type { Sale } from '../models/Sale.js';
import type { Settings } from '../models/Settings.js';
import { WhatsAppMessage, type WhatsAppStatus } from '../models/WhatsAppMessage.js';
import { AppError, isDuplicateKey } from '../utils/errors.js';
import { whatsappDigits } from '../utils/phone.js';
import { renderInvoicePdf, rupees } from './invoice.js';
import { WhatsAppApiError, type WhatsAppClient, type WhatsAppConfig } from './whatsapp.js';

type SaleDoc = InstanceType<typeof Sale>;
type SettingsDoc = InstanceType<typeof Settings>;
type MessageDoc = InstanceType<typeof WhatsAppMessage>;

export function toPublicMessage(m: MessageDoc) {
  return {
    id: String(m._id),
    saleId: String(m.saleId),
    billNumber: m.billNumber,
    to: m.to,
    language: m.language,
    status: m.status,
    statusAt: m.statusAt,
    errorCode: m.errorCode,
    errorMessage: m.errorMessage,
    sentByName: m.sentByName,
    createdAt: m.createdAt,
  };
}

export async function messagesForSale(saleId: mongoose.Types.ObjectId) {
  const messages = await WhatsAppMessage.find({ saleId }).sort({ createdAt: 1 });
  return messages.map(toPublicMessage);
}

const FALLBACK_SHOP = { en: 'our shop', hi: 'हमारी दुकान' };

interface SendOptions {
  sale: SaleDoc;
  settings: SettingsDoc;
  language: 'en' | 'hi';
  idempotencyKey: string;
  user: { id: string; displayName: string };
  timeZone: string;
  config: WhatsAppConfig;
  client: WhatsAppClient;
}

/**
 * Sends a saved bill to its customer through the WhatsApp Cloud API.
 * Only to customers who agreed to WhatsApp messages. Sending the same key again
 * returns the first attempt instead of sending twice. Never changes the bill or stock.
 */
export async function sendBillOnWhatsApp(options: SendOptions): Promise<{ message: MessageDoc; replayed: boolean }> {
  const { sale, settings, language, idempotencyKey, user, config, client } = options;
  const earlier = await WhatsAppMessage.findOne({ idempotencyKey });
  if (earlier) return replay(earlier, sale);

  if (!sale.customerId) {
    throw new AppError(409, 'NO_CUSTOMER', 'This bill has no customer. Send it by hand instead');
  }
  const customer = await Customer.findById(sale.customerId);
  if (!customer?.whatsappOptIn) {
    throw new AppError(409, 'NO_WHATSAPP_CONSENT', 'This customer has not agreed to get bills on WhatsApp');
  }
  const to = whatsappDigits(customer.whatsappNumber || customer.phone);
  if (!to) throw new AppError(409, 'NO_WHATSAPP_NUMBER', 'This customer has no valid WhatsApp number');

  // Saved before calling Meta, so a second click with the same key cannot send again.
  let message: MessageDoc;
  try {
    message = await WhatsAppMessage.create({
      saleId: sale._id,
      customerId: customer._id,
      billNumber: sale.billNumber,
      to,
      language,
      templateName: config.templateName,
      status: 'sending',
      idempotencyKey,
      sentBy: user.id,
      sentByName: user.displayName,
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return replay((await WhatsAppMessage.findOne({ idempotencyKey }))!, sale);
  }

  try {
    const pdf = await renderInvoicePdf(sale, settings, { language, timeZone: options.timeZone });
    message.providerMessageId = await client.sendInvoice({
      to,
      language,
      pdf,
      fileName: `${sale.billNumber}.pdf`,
      bodyValues: [customer.name, settings.shopName || FALLBACK_SHOP[language], sale.billNumber, rupees(sale.grandTotalPaise)],
    });
    message.status = 'accepted';
  } catch (error) {
    message.status = 'failed';
    message.errorCode = error instanceof WhatsAppApiError ? error.code : null;
    message.errorMessage = error instanceof WhatsAppApiError ? error.message : 'Sending failed';
    if (!(error instanceof WhatsAppApiError)) console.error('[whatsapp] send failed', error);
  }
  message.statusAt = new Date();
  await message.save();
  return { message, replayed: false };
}

function replay(message: MessageDoc, sale: SaleDoc) {
  if (String(message.saleId) !== String(sale._id)) {
    throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This key was already used for another bill');
  }
  return { message, replayed: true };
}

// Later steps only. "failed" can follow accepted or sent, but not delivered or read.
const EARLIER: Record<string, WhatsAppStatus[]> = {
  sent: ['sending', 'accepted'],
  delivered: ['sending', 'accepted', 'sent'],
  read: ['sending', 'accepted', 'sent', 'delivered'],
  failed: ['sending', 'accepted', 'sent'],
};

interface StatusUpdate {
  id?: unknown;
  status?: unknown;
  timestamp?: unknown;
  errors?: { code?: unknown; title?: unknown; message?: unknown; error_data?: { details?: unknown } }[];
}

/** Applies the delivery updates in a webhook from Meta. Unknown messages are ignored. */
export async function applyStatusUpdates(payload: unknown): Promise<number> {
  const updates: StatusUpdate[] = [];
  for (const entry of (payload as { entry?: unknown[] })?.entry ?? []) {
    for (const change of (entry as { changes?: unknown[] })?.changes ?? []) {
      const statuses = (change as { value?: { statuses?: unknown } })?.value?.statuses;
      if (Array.isArray(statuses)) updates.push(...statuses);
    }
  }
  let applied = 0;
  for (const update of updates) {
    if (typeof update.id !== 'string' || typeof update.status !== 'string' || !(update.status in EARLIER)) continue;
    const seconds = Number(update.timestamp);
    const error = update.errors?.[0];
    const result = await WhatsAppMessage.updateOne(
      { providerMessageId: update.id, status: { $in: EARLIER[update.status] } },
      {
        $set: {
          status: update.status,
          statusAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date(),
          ...(update.status === 'failed' && {
            errorCode: typeof error?.code === 'number' ? error.code : null,
            errorMessage: [error?.title ?? error?.message, error?.error_data?.details]
              .filter((t) => typeof t === 'string' && t)
              .join(': ')
              .slice(0, 300),
          }),
        },
      },
    );
    applied += result.modifiedCount;
  }
  return applied;
}
