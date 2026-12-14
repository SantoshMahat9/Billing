import { model, Schema } from 'mongoose';
import { ROLES } from '../utils/permissions.js';

const userSchema = new Schema(
  {
    displayName: { type: String, required: true, trim: true },
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true },
    active: { type: Boolean, default: true },
    // Signed up by themselves and not yet approved by the owner. Always inactive.
    pending: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const User = model('User', userSchema);
