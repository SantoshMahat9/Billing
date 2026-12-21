import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { backupFileName, readBackup, RestoreRefused, restoreBackup } from '../src/services/backup.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;

const env = loadEnv({
  NODE_ENV: 'test',
  MONGODB_URI: 'set-below',
  JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256',
});

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await connectDb(mongo.getUri());
});

afterAll(async () => {
  await disconnectDb();
  await mongo?.stop();
});

beforeEach(async () => {
  await resetDatabase();
  app = createApp(env);
});

async function signIn(username: string, role: Role) {
  await createUser({ username, displayName: username, password: 'password-123', role });
  return login(username);
}
async function login(username: string) {
  const res = await request(app).post('/api/auth/login').send({ username, password: 'password-123' });
  return { Authorization: `Bearer ${res.body.token}` };
}

type Auth = Record<string, string>;

async function downloadBackup(auth: Auth) {
  return request(app)
    .get('/api/backup')
    .set(auth)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
}

/** Everything a shop owner would check after a restore. */
async function snapshot(auth: Auth, customerId: string, productId: string) {
  const [product, ledger, sales, movements, purchases, returns] = await Promise.all([
    request(app).get(`/api/products/${productId}`).set(auth),
    request(app).get(`/api/customers/${customerId}/ledger`).set(auth),
    request(app).get('/api/sales').set(auth),
    request(app).get('/api/stock-movements').query({ productId }).set(auth),
    request(app).get('/api/purchases').set(auth),
    request(app).get('/api/returns').set(auth),
  ]);
  return {
    product: product.body.product,
    ledger: ledger.body,
    sales: sales.body,
    movements: movements.body,
    purchases: purchases.body,
    returns: returns.body,
  };
}

describe('backup and restore', () => {
  it('brings the whole shop back exactly, and numbering carries on', async () => {
    const owner = await signIn('owner', 'owner');
    await signIn('counter', 'billing_staff');
    const productId = (
      await request(app)
        .post('/api/products')
        .set(owner)
        .send({ name: 'मिट्टी का दीया', unit: 'piece', purchasePricePaise: 600, sellingPricePaise: 1000, openingStock: 50 })
    ).body.product.id;
    const customerId = (
      await request(app).post('/api/customers').set(owner).send({ name: 'Verma', openingBalancePaise: 5000 })
    ).body.customer.id;
    const sale = (
      await request(app)
        .post('/api/sales')
        .set(owner)
        .send({
          idempotencyKey: randomUUID(),
          customerId,
          items: [{ productId, quantity: 4 }],
          discountPercent: 12.5,
          expectedGrandTotalPaise: 3500,
          payment: { method: 'credit' },
        })
    ).body.sale;
    await request(app)
      .post(`/api/customers/${customerId}/payments`)
      .set(owner)
      .send({ idempotencyKey: randomUUID(), amountPaise: 1500, method: 'upi', reference: 'UPI123' })
      .expect(201);
    await request(app)
      .post(`/api/customers/${customerId}/udhar`)
      .set(owner)
      .send({ idempotencyKey: randomUUID(), amountPaise: 2000, method: 'cash', note: 'Cash lent' })
      .expect(201);
    await request(app).patch(`/api/customers/${customerId}/pay-by`).set(owner).send({ payByDate: '2999-01-31' }).expect(200);
    await request(app)
      .post('/api/purchases')
      .set(owner)
      .send({ idempotencyKey: randomUUID(), items: [{ productId, quantity: 20, unitCostPaise: 550 }], payment: { paidPaise: 11_000, method: 'cash' } })
      .expect(201);
    await request(app)
      .post('/api/returns')
      .set(owner)
      .send({
        idempotencyKey: randomUUID(),
        saleId: sale.id,
        items: [{ productId, quantity: 1, restock: true }],
        reason: 'Cracked',
        refundMethod: 'udhar',
      })
      .expect(201);

    const before = await snapshot(owner, customerId, productId);
    const file = await downloadBackup(owner);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/gzip');
    expect(file.headers['content-disposition']).toMatch(/puja-billing-backup-.*\.jsonl\.gz/);

    // Disaster: everything is gone.
    await mongoose.connection.db!.dropDatabase();
    await resetDatabase();
    expect((await request(app).post('/api/auth/login').send({ username: 'owner', password: 'password-123' })).status).toBe(401);

    const result = await restoreBackup(readBackup(Readable.from(file.body)), { replace: false });
    expect(result.collections).toMatchObject({ users: 2, sales: 1, products: 1, returns: 1, purchases: 1 });
    expect(result.collections).not.toHaveProperty('sessions');

    // Old logins do not survive; passwords do.
    expect((await request(app).get('/api/auth/me').set(owner)).status).toBe(401);
    const ownerAgain = await login('owner');
    const after = await snapshot(ownerAgain, customerId, productId);
    expect(after).toEqual(before);
    expect(after.ledger.balancePaise).toBe(after.ledger.calculatedBalancePaise);
    expect(after.movements.stockCheck.stock).toBe(after.movements.stockCheck.fromMovements);

    // The next bill continues the numbering instead of repeating INV-000001.
    const next = await request(app)
      .post('/api/sales')
      .set(ownerAgain)
      .send({ idempotencyKey: randomUUID(), items: [{ productId, quantity: 1 }], expectedGrandTotalPaise: 1000, payment: { method: 'cash' } });
    expect(next.body.sale.billNumber).toBe('INV-000002');
    // Unique rules are back too: the same bill key cannot be used twice.
    expect(
      (
        await request(app)
          .post('/api/products')
          .set(ownerAgain)
          .send({ name: 'Other', unit: 'piece', purchasePricePaise: 1, sellingPricePaise: 1, openingStock: 0, barcodes: ['8901'] })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/products')
          .set(ownerAgain)
          .send({ name: 'Copy', unit: 'piece', purchasePricePaise: 1, sellingPricePaise: 1, openingStock: 0, barcodes: ['8901'] })
      ).body.error.code,
    ).toBe('BARCODE_TAKEN');
  });

  it('will not mix a backup into a database that has data, unless told to replace it', async () => {
    const owner = await signIn('owner', 'owner');
    const file = (await downloadBackup(owner)).body as Buffer;
    await request(app)
      .post('/api/customers')
      .set(owner)
      .send({ name: 'Added after the backup' })
      .expect(201);

    await expect(restoreBackup(readBackup(Readable.from(file)), { replace: false })).rejects.toBeInstanceOf(RestoreRefused);
    await restoreBackup(readBackup(Readable.from(file)), { replace: true });
    const customers = await request(app).get('/api/customers').set(await login('owner'));
    expect(customers.body.customers).toEqual([]);
  });

  it('names files in the shop\'s time, so a night backup gets that night\'s date', async () => {
    const lateNightIst = new Date('2026-01-31T20:35:00Z'); // 2:05 am on 1 February in India
    expect(backupFileName(lateNightIst, 'Asia/Kolkata')).toBe('puja-billing-backup-2026-02-01-02-05.jsonl.gz');
    expect(backupFileName(lateNightIst, 'UTC')).toBe('puja-billing-backup-2026-01-31-20-35.jsonl.gz');
    const midnight = new Date('2026-03-04T18:30:00Z'); // 00:00 in India: hour is 00, not 24
    expect(backupFileName(midnight, 'Asia/Kolkata')).toBe('puja-billing-backup-2026-03-05-00-00.jsonl.gz');
  });

  it('refuses a file that is not a backup', async () => {
    const { gzipSync } = await import('node:zlib');
    await expect(
      restoreBackup(readBackup(Readable.from(gzipSync('hello\n'))), { replace: true }),
    ).rejects.toBeInstanceOf(RestoreRefused);
  });

  it('can be downloaded by the owner only', async () => {
    const manager = await signIn('manager', 'manager');
    const owner = await signIn('owner', 'owner');
    const download = await downloadBackup(owner);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toMatch(
      /^attachment; filename="puja-billing-backup-\d{4}-\d\d-\d\d-\d\d-\d\d\.jsonl\.gz"$/,
    );
    expect(download.headers['cache-control']).toBe('no-store');
    expect((await downloadBackup(manager)).status).toBe(403);
    expect((await request(app).get('/api/backup')).status).toBe(401);
  });
});
