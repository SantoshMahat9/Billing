import { model, Schema } from 'mongoose';

/** How money leaves the shop. 'bank' covers transfers and cheques. */
export const SUPPLIER_PAY_METHODS = ['cash', 'upi', 'bank'] as const;
export const SUPPLIER_CORRECTIONS = ['reduce', 'increase'] as const;

// What changes the amount owed to a supplier after a purchase. Rows are never edited.
const supplierPaymentSchema = new Schema(
  {
    paymentNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1 },
    // No money moves with these two; the note says why. 'reduce': goods sent back, a discount
    // or a correction. 'increase': a correction when too little was recorded.
    method: { type: String, enum: [...SUPPLIER_PAY_METHODS, ...SUPPLIER_CORRECTIONS], required: true },
    reference: String,
    note: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

supplierPaymentSchema.index({ createdAt: -1 });

export const SupplierPayment = model('SupplierPayment', supplierPaymentSchema);
