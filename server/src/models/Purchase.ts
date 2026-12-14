import { model, Schema } from 'mongoose';
import { SUPPLIER_PAY_METHODS } from './SupplierPayment.js';

// Name and code are copied in, so later product edits never change an old purchase.
const purchaseItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productCode: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    quantityMilli: { type: Number, required: true },
    unitCostPaise: { type: Number, required: true },
    lineTotalPaise: { type: Number, required: true },
  },
  { _id: false },
);

/** Goods bought for the shop (stock in). Saved purchases are never edited. */
const purchaseSchema = new Schema(
  {
    purchaseNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null, index: true },
    supplierName: { type: String, default: null },
    // The number printed on the supplier's own bill.
    supplierInvoiceNumber: { type: String, default: '' },
    note: { type: String, default: '' },
    items: { type: [purchaseItemSchema], required: true },
    totalPaise: { type: Number, required: true },
    // Paid when the goods came in. null on purchases saved before payments were recorded.
    paidPaise: { type: Number, default: null },
    paymentMethod: { type: String, enum: [...SUPPLIER_PAY_METHODS, null], default: null },
    paymentReference: { type: String, default: '' },
    // Left to pay when it was saved; added to the supplier's balance.
    duePaise: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

purchaseSchema.index({ createdAt: -1 });

export const Purchase = model('Purchase', purchaseSchema);
