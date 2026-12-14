import { model, Schema } from 'mongoose';

// One row per signed-in device. Deleting the row makes that device's token useless.
const sessionSchema = new Schema({
  _id: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // MongoDB removes the row automatically after this time.
  expiresAt: { type: Date, required: true, expires: 0 },
});

export const Session = model('Session', sessionSchema);
