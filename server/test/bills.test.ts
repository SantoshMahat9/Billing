import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { Product } from '../src/models/Product.js';
import { Sale } from '../src/models/Sale.js';
import { StockMovement } from '../src/models/StockMovement.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let tokens: Record<Role | 'staff2', string>;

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
  const signIn = async (username: string, role: Role) => {
    await createUser({ username, displayName: username, password: 'password-123', role });
    const res = await request(app).post('/api/auth/login').send({ username, password: 'password-123' });
    return res.body.token as string;
  };
  tokens = {
    owner: await signIn('owner', 'owner'),
    manager: await signIn('manager', 'manager'),
    billing_staff: await signIn('billing_staff', 'billing_staff'),
    staff2: await signIn('staff2', 'billing_staff'),
  };
});

const as = (who: keyof typeof tokens) => ({ Authorization: `Bearer ${tokens[who]}` });

async function product(name: string, price: number) {
  const res = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({ name, unit: 'piece', purchasePricePaise: 1, sellingPricePaise: price, openingStock: 1000 });
  return res.body.product.id as string;
}

async function sale(items: { productId: string; quantity: number }[], total: number, who: keyof typeof tokens = 'billing_staff', payment: object = { method: 'cash' }) {
  const res = await request(app)
    .post('/api/sales')
    .set(as(who))
    .send({ idempotencyKey: randomUUID(), items, expectedGrandTotalPaise: total, payment });
  expect(res.status).toBe(201);
  return res.body.sale;
}

const pageCount = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;

const getPdf = (id: string, who: keyof typeof tokens, lang = 'en') =>
  request(app)
    .get(`/api/sales/${id}/invoice.pdf`)
    .query({ lang })
    .set(as(who))
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

describe('invoice PDF', () => {
  it('is a PDF named after the bill, with Hindi and English names', async () => {
    const id = await product('श्री गणेश मूर्ति (Pital) 6 inch', 125_000);
    const bill = await sale([{ productId: id, quantity: 2 }], 250_000);
    for (const lang of ['en', 'hi']) {
      const res = await getPdf(bill.id, 'billing_staff', lang);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain('INV-000001.pdf');
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect(pageCount(res.body)).toBe(1);
    }
  });

  it('continues onto more pages for a long bill', async () => {
    const ids = await Promise.all(Array.from({ length: 70 }, (_, i) => product(`Item number ${i + 1}`, 100)));
    const bill = await sale(ids.map((productId) => ({ productId, quantity: 1 })), 7000);
    const res = await getPdf(bill.id, 'owner');
    expect(pageCount(res.body)).toBeGreaterThan(1);
  });

  it('can be printed again and again without touching sales or stock', async () => {
    const id = await product('Diya', 500);
    const bill = await sale([{ productId: id, quantity: 3 }], 1500);
    const before = {
      sales: await Sale.countDocuments(),
      movements: await StockMovement.countDocuments(),
      stock: (await Product.findById(id))!.stockMilli,
    };
    for (let i = 0; i < 3; i++) expect((await getPdf(bill.id, 'manager')).status).toBe(200);
    expect({
      sales: await Sale.countDocuments(),
      movements: await StockMovement.countDocuments(),
      stock: (await Product.findById(id))!.stockMilli,
    }).toEqual(before);
  });
});

describe('who can see a bill', () => {
  it('lets billing staff open their own bills only', async () => {
    const id = await product('Diya', 500);
    const mine = await sale([{ productId: id, quantity: 1 }], 500, 'billing_staff');
    expect((await request(app).get(`/api/sales/${mine.id}`).set(as('billing_staff'))).status).toBe(200);
    expect((await getPdf(mine.id, 'billing_staff')).status).toBe(200);
    expect((await request(app).get(`/api/sales/${mine.id}`).set(as('staff2'))).status).toBe(403);
    expect((await getPdf(mine.id, 'staff2')).status).toBe(403);
    expect((await request(app).get(`/api/sales/${mine.id}`).set(as('manager'))).status).toBe(200);
  });

  it('keeps bill history for owner and manager', async () => {
    expect((await request(app).get('/api/sales').set(as('billing_staff'))).status).toBe(403);
    expect((await request(app).get('/api/sales').set(as('manager'))).status).toBe(200);
  });
});

describe('bill history', () => {
  it('lists newest first and filters by bill number, customer, method and date', async () => {
    const id = await product('Diya', 500);
    const customer = await request(app)
      .post('/api/customers')
      .set(as('owner'))
      .send({ name: 'Verma Traders' });
    await sale([{ productId: id, quantity: 1 }], 500);
    await sale([{ productId: id, quantity: 2 }], 1000, 'billing_staff', { method: 'upi' });
    await request(app)
      .post('/api/sales')
      .set(as('owner'))
      .send({
        idempotencyKey: randomUUID(),
        customerId: customer.body.customer.id,
        items: [{ productId: id, quantity: 3 }],
        expectedGrandTotalPaise: 1500,
        payment: { method: 'credit' },
      })
      .expect(201);

    const list = async (query: object = {}) =>
      (await request(app).get('/api/sales').query(query).set(as('owner'))).body;

    const all = await list();
    expect(all.sales.map((s: { billNumber: string }) => s.billNumber)).toEqual(['INV-000003', 'INV-000002', 'INV-000001']);
    expect(all).toMatchObject({ total: 3, totalPaise: 3000 });
    expect((await list({ search: '000002' })).total).toBe(1);
    expect((await list({ search: 'verma' })).sales[0].billNumber).toBe('INV-000003');
    expect((await list({ method: 'upi' })).totalPaise).toBe(1000);
    expect((await list({ customerId: customer.body.customer.id })).totalPaise).toBe(1500);

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    expect((await list({ from: yesterday, to: tomorrow })).total).toBe(3);
    expect((await list({ from: tomorrow })).total).toBe(0);
    expect((await request(app).get('/api/sales').query({ from: 'monday' }).set(as('owner'))).status).toBe(400);
  });
});

describe('receipt settings', () => {
  it('accepts 58 or 80 mm paper only', async () => {
    const set = (receiptWidthMm: unknown) =>
      request(app).patch('/api/settings').set(as('owner')).send({ receiptWidthMm });
    expect((await set(58)).body.settings.receiptWidthMm).toBe(58);
    expect((await set(70)).status).toBe(400);
  });
});
