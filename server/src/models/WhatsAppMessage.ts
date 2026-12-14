import { model, Schema } from 'mongoose';

/**
 * How far a message got, in order. Meta reports each step through the webhook;
 * a step is never moved backwards (a late "sent" does not undo "read").
 */
export const WHATSAPP_STATUSES = ['sending', 'accepted', 'sent', 'delivered', 'read', 'failed'] as const;
export type WhatsAppStatus = (typeof WHATSAPP_STATUSES)[number];

// One record per attempt to send a bill automatically.
const whatsAppMessageSchema = new Schema(
  {
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    billNumber: { type: String, required: true },
    // Country code and number, digits only.
    to: { type: String, required: true },
    language: { type: String, enum: ['en', 'hi'], required: true },
    templateName: { type: String, required: true },
    status: { type: String, enum: WHATSAPP_STATUSES, required: true },
    statusAt: { type: Date, default: () => new Date() },
    // Meta's message id (wamid...), used to match delivery updates.
    providerMessageId: { type: String, default: null },
    errorCode: { type: Number, default: null },
    errorMessage: { type: String, default: '' },
    idempotencyKey: { type: String, required: true, unique: true },
    sentBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sentByName: { type: String, required: true },
  },
  { timestamps: true },
);

whatsAppMessageSchema.index(
  { providerMessageId: 1 },
  { unique: true, partialFilterExpression: { providerMessageId: { $type: 'string' } } },
);

export const WhatsAppMessage = model('WhatsAppMessage', whatsAppMessageSchema);
