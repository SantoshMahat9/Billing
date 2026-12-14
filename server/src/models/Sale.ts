import { model, Schema } from 'mongoose';

// 'mixed': paid in more than one way (cash + UPI, or part paid with the rest as Udhar).
// The parts are in `payments` and `dueAmountPaise`; reports read those, not this label.
export const SALE_PAYMENT_METHODS = ['cash', 'upi', 'credit', 'mixed'] as const;
// Methods that bring money in now. A credit sale has no payment rows.
export const PAID_METHODS = ['cash', 'upi'] as const;

// Name, code and price are copied into the bill, so later product edits
// never change an old bill.
const saleItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productCode: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    quantityMilli: { type: Number, required: true },
    unitPricePaise: { type: Number, required: true },
    lineTotalPaise: { type: Number, required: true },
    // The product's purchase price when sold, for profit estimates. Not shown on bills.
    unitCostPaise: { type: Number, default: null },
  },
  { _id: false },
);

const paymentSchema = new Schema(
  {
    method: { type: String, enum: PAID_METHODS, required: true },
    amountPaise: { type: Number, required: true },
    reference: String,
  },
  { _id: false },
);

const saleSchema = new Schema(
  {
    billNumber: { type: String, required: true, unique: true },
    // Sent by the browser; a repeated submit with the same key returns the first bill.
    idempotencyKey: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    customerName: { type: String, default: null },
    items: { type: [saleItemSchema], required: true },
    subtotalPaise: { type: Number, required: true },
    discountPercent: { type: Number, required: true },
    discountAmountPaise: { type: Number, required: true },
    // null: rounding to whole rupees was off when the bill was made.
    roundOffPaise: { type: Number, default: null },
    grandTotalPaise: { type: Number, required: true },
    paymentMethod: { type: String, enum: SALE_PAYMENT_METHODS, required: true },
    paidAmountPaise: { type: Number, required: true },
    dueAmountPaise: { type: Number, required: true },
    payments: { type: [paymentSchema], default: [] },
    cashReceivedPaise: { type: Number, default: null },
    changePaise: { type: Number, default: null },
    // Money given back (or Udhar taken off) for returned goods, so far.
    refundedPaise: { type: Number, default: 0 },
    status: { type: String, enum: ['completed'], default: 'completed' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

saleSchema.index({ createdAt: -1 });

export const Sale = model('Sale', saleSchema);
