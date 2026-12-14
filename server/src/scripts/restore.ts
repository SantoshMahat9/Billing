// Puts a backup back into the database in MONGODB_URI.
//   npm run restore -- D:\Backups\puja-billing-backup-2026-12-11-21-00.jsonl.gz
// The database must be empty. To overwrite one that has data, add --replace;
// you will be asked to type the database name to confirm.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import '../app.js'; // registers every model, so their indexes are rebuilt
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../config/db.js';
import { loadDatabaseUri } from '../config/env.js';
import { readBackup, RestoreRefused, restoreBackup } from '../services/backup.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { replace: { type: 'boolean', default: false } },
});
const file = positionals[0];
if (!file) {
  console.error('Give the backup file: npm run restore -- <file> [--replace]');
  process.exit(1);
}

await connectDb(loadDatabaseUri());
try {
  const name = mongoose.connection.db!.databaseName;
  if (values.replace) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`This deletes everything in the database "${name}". Type its name to continue: `);
    rl.close();
    if (answer.trim() !== name) throw new RestoreRefused('Not confirmed. Nothing was changed');
  }
  const result = await restoreBackup(readBackup(createReadStream(file)), { replace: values.replace });
  console.log(`Restored the backup from ${result.createdAt} into "${name}":`);
  for (const [collection, count] of Object.entries(result.collections)) console.log(`  ${collection}: ${count}`);
  console.log('Everyone needs to sign in again.');
} catch (error) {
  if (error instanceof RestoreRefused) {
    console.error(error.message);
    process.exitCode = 1;
  } else throw error;
} finally {
  await disconnectDb();
}
