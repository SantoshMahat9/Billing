import { model, Schema } from 'mongoose';

const categorySchema = new Schema(
  { name: { type: String, required: true, trim: true } },
  { timestamps: true },
);

// "Agarbatti" and "agarbatti" count as the same category.
categorySchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const Category = model('Category', categorySchema);
