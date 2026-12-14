// Saves a backup file of the whole database.
//   npm run backup                      -> into server/backups
//   npm run backup -- --out D:\Backups --keep 30
// --keep N deletes the oldest backup files in that folder, keeping the newest N.
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { createGzip } from 'node:zlib';
import { connectDb, disconnectDb } from '../config/db.js';
import { loadDatabaseUri } from '../config/env.js';
import { backupFileName, backupLines } from '../services/backup.js';

const { values } = parseArgs({ options: { out: { type: 'string', default: 'backups' }, keep: { type: 'string' } } });
const dir = path.resolve(values.out!);
const keep = values.keep === undefined ? undefined : Number(values.keep);
if (keep !== undefined && !(Number.isInteger(keep) && keep >= 1)) throw new Error('--keep must be 1 or more');

await connectDb(loadDatabaseUri());
try {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, backupFileName());
  await pipeline(Readable.from(backupLines()), createGzip(), createWriteStream(file));
  console.log(`Backup saved: ${file} (${Math.ceil((await stat(file)).size / 1024)} KB)`);

  if (keep) {
    const old = (await readdir(dir)).filter((f) => /^puja-billing-backup-.*\.jsonl\.gz$/.test(f)).sort().reverse().slice(keep);
    for (const f of old) await rm(path.join(dir, f));
    if (old.length) console.log(`Removed ${old.length} older backup(s)`);
  }
} finally {
  await disconnectDb();
}
