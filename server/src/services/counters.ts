import type { ClientSession } from 'mongoose';
import { Counter } from '../models/Counter.js';

/** Next number in a named sequence. Inside a transaction, an aborted sale leaves no gap. */
export async function nextSequence(name: string, session?: ClientSession): Promise<number> {
  const counter = await Counter.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', session },
  );
  return counter!.seq;
}
