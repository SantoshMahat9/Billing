import { describe, expect, it } from 'vitest';
import { hasDbName } from '../src/config/db.js';

describe('connection string', () => {
  it('knows whether it names a database', () => {
    expect(hasDbName('mongodb+srv://u:p@cluster0.ab.mongodb.net/puja_billing?retryWrites=true')).toBe(true);
    expect(hasDbName('mongodb://127.0.0.1:27017/puja_billing?replicaSet=rs0')).toBe(true);
    expect(hasDbName('mongodb+srv://u:p@cluster0.ab.mongodb.net/?retryWrites=true&w=majority')).toBe(false);
    expect(hasDbName('mongodb+srv://u:p@cluster0.ab.mongodb.net')).toBe(false);
    expect(hasDbName('mongodb+srv://u:p@cluster0.ab.mongodb.net/')).toBe(false);
  });
});
