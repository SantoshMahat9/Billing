import { model, Schema } from 'mongoose';

export const REFUND_METHODS = ['cash', 'upi', 'udhar'] as const;

const returnItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productCode: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    quantityMilli: { type: Number, required: true },
    unitPricePaise: { type: Number, required: true },
    // What the customer actually paid for these, after the bill discount.
    refundPaise: { type: Number, required: true },
    unitCostPaise: { type: Number, default: null },
    // Put back on the shelf (stock goes up) or not (damaged, thrown away).
    restock: { type: Boolean, required: true },
  },
  { _id: false },
);

/** Goods brought back against a bill. Saved returns are never edited. */
const saleReturnSchema = new Schema(
  {
    returnNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
    billNumber: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    customerName: { type: String, default: null },
    items: { type: [returnItemSchema], required: true },
    reason: { type: String, required: true },
    // udhar: taken off what the customer owes instead of paying money back.
    refundMethod: { type: String, enum: REFUND_METHODS, required: true },
    refundPaise: { type: Number, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

saleReturnSchema.index({ createdAt: -1 });

export const SaleReturn = model('SaleReturn', saleReturnSchema, 'returns');
