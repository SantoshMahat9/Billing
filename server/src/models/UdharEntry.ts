import { model, Schema } from 'mongoose';

// Udhar given without a bill, such as cash lent to a customer. Rows are never edited.
const udharEntrySchema = new Schema(
  {
    entryNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1 },
    // cash and upi left the shop's till or bank; other did not (an old amount that was forgotten).
    method: { type: String, enum: ['cash', 'upi', 'other'], required: true },
    // What it was for. There is no bill to explain it, so it is always asked for.
    note: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const UdharEntry = model('UdharEntry', udharEntrySchema);
