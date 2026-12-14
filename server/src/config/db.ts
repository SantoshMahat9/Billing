import mongoose from 'mongoose';

export async function connectDb(uri: string): Promise<void> {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
}

/** Waits for unique indexes to exist, so duplicates cannot slip in at startup. */
export async function ensureIndexes(): Promise<void> {
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

export function isDbUp(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}
