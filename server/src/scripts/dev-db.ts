// A local MongoDB for development, so nothing needs to be installed.
// Data is kept in server/.devdb. Do not use this for the real shop.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const dbPath = fileURLToPath(new URL('../../.devdb', import.meta.url));
mkdirSync(dbPath, { recursive: true });

// A replica set is needed for the database transactions used by billing later.
const replSet = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27017, dbPath }],
});

console.log(`Development database running on port 27017 (data in ${dbPath})`);
console.log('Press Ctrl+C to stop.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void replSet.stop({ doCleanup: false }).then(() => process.exit(0));
  });
}
