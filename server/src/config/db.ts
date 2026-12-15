import mongoose from 'mongoose';

export const DEFAULT_DB_NAME = 'puja_billing';

/** True when the connection string names a database: mongodb+srv://user:pass@host/<name>?... */
export const hasDbName = (uri: string) => /^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/.test(uri.trim());

export async function connectDb(uri: string): Promise<void> {
  // Atlas's copied string has no database name; without one the data would go
  // into a database called "test".
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
    ...(!hasDbName(uri) && { dbName: DEFAULT_DB_NAME }),
  });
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
