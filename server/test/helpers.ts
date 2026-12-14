import mongoose from 'mongoose';

/** Empties every collection and makes sure all indexes exist. */
export async function resetDatabase() {
  // Emptying is used instead of dropping the database: on a replica set the
  // drop finishes in the background and races with the next test.
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).createIndexes()));
}
