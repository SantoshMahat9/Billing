import { model, Schema } from 'mongoose';

const customerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: '', index: true },
    whatsappNumber: { type: String, default: '' },
    // Invoices may only be sent on WhatsApp after the customer agrees.
    whatsappOptIn: { type: Boolean, default: false },
    whatsappOptInAt: { type: Date, default: null },
    whatsappOptInBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    address: { type: String, default: '' },
    // What the customer already owed before they were entered in this system.
    openingBalancePaise: { type: Number, default: 0, min: 0, immutable: true },
    // Current Udhar. Only changed together with the record that explains it
    // (a bill, a payment, a return or Udhar without a bill).
    balancePaise: { type: Number, default: 0 },
    // The most Udhar this customer may have. null means no limit; 0 means no Udhar.
    creditLimitPaise: { type: Number, default: null, min: 0 },
    // The day the customer promised to pay, as "2026-12-31" on the shop's calendar.
    // Taken off again once nothing is due.
    payByDate: { type: String, default: null },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

customerSchema.index({ balancePaise: -1 });

export const Customer = model('Customer', customerSchema);
