import { model, Schema } from 'mongoose';

// Money a customer pays against their Udhar. Rows are never edited.
const customerPaymentSchema = new Schema(
  {
    receiptNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ['cash', 'upi'], required: true },
    reference: String,
    note: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const CustomerPayment = model('CustomerPayment', customerPaymentSchema);
