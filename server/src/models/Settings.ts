import { model, Schema } from 'mongoose';

export const SETTINGS_ID = 'shop';
export const LANGUAGES = ['en', 'hi'] as const;

// A single document holding the shop-wide settings.
// Tax, printer and WhatsApp settings are added once those decisions are made.
const settingsSchema = new Schema(
  {
    _id: { type: String, default: SETTINGS_ID },
    shopName: { type: String, default: '' },
    address: { type: String, default: '' },
    phone: { type: String, default: '' },
    invoicePrefix: { type: String, default: 'INV' },
    invoiceFooter: { type: String, default: '' },
    defaultLanguage: { type: String, enum: LANGUAGES, default: 'en' },
    maxDiscountPercent: { type: Number, min: 0, max: 100, default: 100 },
    billingStaffCanDiscount: { type: Boolean, default: false },
    // Giving Udhar and taking returns are the owner's decision for billing staff.
    billingStaffCanGiveUdhar: { type: Boolean, default: true },
    billingStaffCanReturn: { type: Boolean, default: false },
    // Round the payable amount of each new bill to the nearest rupee.
    roundBills: { type: Boolean, default: false },
    // Thermal receipt paper width; 58 and 80 mm are the common sizes.
    receiptWidthMm: { type: Number, enum: [58, 80], default: 80 },
  },
  { timestamps: true },
);

export const Settings = model('Settings', settingsSchema);
