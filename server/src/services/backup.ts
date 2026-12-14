import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import mongoose from 'mongoose';
import { ensureIndexes } from '../config/db.js';

// A backup is gzipped JSON Lines: a header line, then one line per record.
// Records are Extended JSON, so ids, dates and numbers come back exactly as they were.

export const BACKUP_FORMAT = 'puja-billing-backup';
const VERSION = 1;
// Logins are not backed up: after a restore everyone signs in again.
const SKIPPED = new Set(['sessions']);

const { EJSON } = mongoose.mongo.BSON;

interface Header {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  database: string;
  collections: Record<string, number>;
}

function db() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('Not connected to the database');
  return database;
}

async function collectionNames() {
  const names = (await db().listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((name) => !SKIPPED.has(name) && !name.startsWith('system.'));
  return names.sort();
}

/**
 * Every record, as lines of text. On a replica set (Atlas, and `npm run dev:db`)
 * all collections are read at one moment, so a sale being saved meanwhile is
 * either wholly in the backup or wholly out of it.
 */
export async function* backupLines(): AsyncGenerator<string> {
  const hello = await db().admin().command({ hello: 1 });
  const session = hello.setName ? mongoose.connection.getClient().startSession({ snapshot: true }) : undefined;
  try {
    const names = await collectionNames();
    const counts: Record<string, number> = {};
    for (const name of names) counts[name] = await db().collection(name).countDocuments({}, { session });
    const header: Header = {
      format: BACKUP_FORMAT,
      version: VERSION,
      createdAt: new Date().toISOString(),
      database: db().databaseName,
      collections: counts,
    };
    yield `${JSON.stringify(header)}\n`;
    for (const name of names) {
      for await (const doc of db().collection(name).find({}, { session }).sort({ _id: 1 })) {
        yield `${EJSON.stringify({ c: name, d: doc }, { relaxed: false })}\n`;
      }
    }
  } finally {
    await session?.endSession();
  }
}

/**
 * puja-billing-backup-2026-01-31-18-05.jsonl.gz, in the shop's time, so a nightly
 * backup is named after the day it was made there. Names sort by time.
 */
export function backupFileName(date = new Date(), timeZone?: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `puja-billing-backup-${parts.year}-${parts.month}-${parts.day}-${parts.hour}-${parts.minute}.jsonl.gz`;
}

/** Reads the lines of a .jsonl.gz backup. */
export function readBackup(gzipped: Readable): AsyncIterable<string> {
  return createInterface({ input: gzipped.pipe(createGunzip()), crlfDelay: Infinity });
}

export class RestoreRefused extends Error {}

/**
 * Puts a backup into the connected database. Refuses to mix it into existing
 * data: the database must be empty, or `replace` must be given, which first
 * empties every collection the app uses.
 */
export async function restoreBackup(lines: AsyncIterable<string>, options: { replace: boolean }) {
  const iterator = lines[Symbol.asyncIterator]();
  const first = await iterator.next();
  let header: Header;
  try {
    header = JSON.parse(first.done ? '' : first.value);
  } catch {
    throw new RestoreRefused('This is not a backup file');
  }
  if (header.format !== BACKUP_FORMAT) throw new RestoreRefused('This is not a backup file');
  if (header.version > VERSION) throw new RestoreRefused('This backup was made by a newer version of the app');

  const existing = await collectionNames();
  const nonEmpty: string[] = [];
  // Failed sign-ins on a new, empty database write audit entries; those do not count as data.
  for (const name of existing) {
    if (name !== 'auditlogs' && (await db().collection(name).estimatedDocumentCount())) nonEmpty.push(name);
  }
  if (nonEmpty.length && !options.replace) {
    throw new RestoreRefused(`The database already has data (${nonEmpty.join(', ')}). Use --replace to overwrite it`);
  }
  for (const name of [...existing, 'sessions']) await db().collection(name).deleteMany({});

  const restored: Record<string, number> = {};
  let batch: { name: string; docs: Record<string, unknown>[] } | null = null;
  const flush = async () => {
    if (batch?.docs.length) {
      await db().collection(batch.name).insertMany(batch.docs, { ordered: true });
      restored[batch.name] = (restored[batch.name] ?? 0) + batch.docs.length;
    }
    batch = null;
  };
  for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
    if (!next.value.trim()) continue;
    const { c: name, d: doc } = EJSON.parse(next.value, { relaxed: false }) as { c: string; d: Record<string, unknown> };
    if (SKIPPED.has(name)) continue;
    if (batch && (batch.name !== name || batch.docs.length >= 500)) await flush();
    batch ??= { name, docs: [] };
    batch.docs.push(doc);
  }
  await flush();

  for (const [name, expected] of Object.entries(header.collections)) {
    if ((restored[name] ?? 0) !== expected) {
      throw new Error(`Backup is incomplete: ${name} has ${restored[name] ?? 0} of ${expected} records`);
    }
  }
  await ensureIndexes();
  return { createdAt: header.createdAt, collections: restored };
}
