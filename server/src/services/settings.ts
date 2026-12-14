import { Settings, SETTINGS_ID } from '../models/Settings.js';
import { isDuplicateKey } from '../utils/errors.js';

/** Returns the shop settings, creating them with defaults on first use. */
export async function getSettings() {
  const existing = await Settings.findById(SETTINGS_ID);
  if (existing) return existing;
  try {
    return await Settings.create({ _id: SETTINGS_ID });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return (await Settings.findById(SETTINGS_ID))!;
  }
}
