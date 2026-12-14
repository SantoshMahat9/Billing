import { model, Schema } from 'mongoose';

export const UNITS = [
  'piece',
  'packet',
  'box',
  'dozen',
  'bundle',
  'kg',
  'gram',
  'litre',
  'ml',
] as const;

// Money is stored as whole paise and quantities as whole thousandths,
// so that repeated additions never produce rounding errors.
const productSchema = new Schema(
  {
    productCode: { type: String, required: true, unique: true, immutable: true },
    name: { type: String, required: true, trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    unit: { type: String, enum: UNITS, required: true },
    purchasePricePaise: { type: Number, required: true, min: 0 },
    sellingPricePaise: { type: Number, required: true, min: 0 },
    mrpPaise: { type: Number, min: 0, default: null },
    // Only changed together with a StockMovement record.
    stockMilli: { type: Number, required: true, default: 0 },
    reorderLevelMilli: { type: Number, required: true, default: 0 },
    barcodes: { type: [String], default: [] },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

// A barcode may belong to one product only. Products without barcodes are skipped.
productSchema.index(
  { barcodes: 1 },
  { unique: true, partialFilterExpression: { 'barcodes.0': { $exists: true } } },
);

export const Product = model('Product', productSchema);
