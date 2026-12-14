import { model, Schema } from 'mongoose';

const supplierSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    notes: { type: String, default: '' },
    // Owed to the supplier before this system. Entered once.
    openingBalancePaise: { type: Number, default: 0, min: 0 },
    // What the shop owes now. Only changed together with a purchase or a payment.
    balancePaise: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

supplierSchema.index({ balancePaise: -1 });
// "Shiv Traders" and "shiv traders" are the same supplier.
supplierSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const Supplier = model('Supplier', supplierSchema);
