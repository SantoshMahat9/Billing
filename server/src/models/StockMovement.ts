import { model, Schema } from 'mongoose';

export const MOVEMENT_TYPES = [
  'opening',
  'purchase',
  'sale',
  'return',
  // Adjustments, by reason:
  'damage',
  'expiry',
  'internal_use',
  'correction',
  'stock_count',
  'other',
] as const;
export const ADJUSTMENT_TYPES = ['damage', 'expiry', 'internal_use', 'correction', 'stock_count', 'other'] as const;

// The ledger that explains every stock change. Rows are never edited.
const stockMovementSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    movementType: { type: String, enum: MOVEMENT_TYPES, required: true },
    quantityDeltaMilli: { type: Number, required: true },
    // What caused the movement, e.g. referenceType 'sale' + the sale's id.
    referenceType: String,
    referenceId: { type: Schema.Types.ObjectId, default: null },
    // Bill, purchase or return number, for showing the history without lookups.
    referenceNumber: String,
    reason: String,
    note: String,
    // Only for adjustments, which are saved on their own.
    idempotencyKey: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

stockMovementSchema.index({ productId: 1, createdAt: -1, _id: -1 });
stockMovementSchema.index({ createdAt: -1, _id: -1 });
stockMovementSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const StockMovement = model('StockMovement', stockMovementSchema);
