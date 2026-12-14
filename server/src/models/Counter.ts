import { model, Schema } from 'mongoose';

// Hands out sequence numbers (product codes now, bill numbers later).
const counterSchema = new Schema({
  _id: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 },
});

export const Counter = model('Counter', counterSchema);
