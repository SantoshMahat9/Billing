import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Product } from '../src/models/Product.js';
import { Sale } from '../src/models/Sale.js';
import { StockMovement } from '../src/models/StockMovement.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let tokens: Record<Role, string>;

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
  const signIn = async (role: Role) => {
    await createUser({ username: role, displayName: role, password: 'password-123', role });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: role, password: 'password-123' });
    return res.body.token as string;
  };
  tokens = {
    owner: await signIn('owner'),
    manager: await signIn('manager'),
    billing_staff: await signIn('billing_staff'),
  };
});

const as = (role: Role) => ({ Authorization: `Bearer ${tokens[role]}` });

async function product(fields: { price: number; stock: number; unit?: string; name?: string }) {
  const res = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({
      name: fields.name ?? 'Item',
      unit: fields.unit ?? 'piece',
      purchasePricePaise: 1,
      sellingPricePaise: fields.price,
      openingStock: fields.stock,
    });
  expect(res.status).toBe(201);
  return res.body.product.id as string;
}

const stockOf = async (id: string) => (await Product.findById(id))!.stockMilli / 1000;

interface SaleBody {
  items: { productId: string; quantity: number }[];
  discountPercent?: number;
  expectedGrandTotalPaise: number;
  idempotencyKey?: string;
  payment?: object;
}

const sell = (body: SaleBody, role: Role = 'billing_staff') =>
  request(app)
    .post('/api/sales')
    .set(as(role))
    .send({ idempotencyKey: randomUUID(), payment: { method: 'cash' }, ...body });

describe('completing a sale', () => {
  it('saves the bill, applies the discount and reduces stock exactly once', async () => {
    const id = await product({ price: 1_000_000, stock: 5 });
    const res = await sell(
      { items: [{ productId: id, quantity: 1 }], discountPercent: 10, expectedGrandTotalPaise: 900_000 },
      'manager',
    );
    expect(res.status).toBe(201);
    expect(res.body.sale).toMatchObject({
      billNumber: 'INV-000001',
      subtotalPaise: 1_000_000,
      discountPercent: 10,
      discountAmountPaise: 100_000,
      grandTotalPaise: 900_000,
      paidAmountPaise: 900_000,
      dueAmountPaise: 0,
    });
    expect(await stockOf(id)).toBe(4);
    const movements = await StockMovement.find({ movementType: 'sale' });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ quantityDeltaMilli: -1000, referenceType: 'sale' });
    expect(String(movements[0].referenceId)).toBe(res.body.sale.id);
  });

  it('combines repeated lines of the same product', async () => {
    const id = await product({ price: 2550, stock: 10 });
    const res = await sell({
      items: [
        { productId: id, quantity: 2 },
        { productId: id, quantity: 3 },
      ],
      expectedGrandTotalPaise: 12_750,
    });
    expect(res.body.sale.items).toHaveLength(1);
    expect(res.body.sale.items[0].quantity).toBe(5);
    expect(await stockOf(id)).toBe(5);
  });

  it('numbers bills in order using the shop prefix', async () => {
    await request(app).patch('/api/settings').set(as('owner')).send({ invoicePrefix: 'PUJA' });
    const id = await product({ price: 100, stock: 10 });
    for (const expected of ['PUJA-000001', 'PUJA-000002']) {
      const res = await sell({ items: [{ productId: id, quantity: 1 }], expectedGrandTotalPaise: 100 });
      expect(res.body.sale.billNumber).toBe(expected);
    }
  });

  it('allows fractions for kg but not for pieces', async () => {
    const rice = await product({ price: 6000, stock: 10, unit: 'kg' });
    const diya = await product({ price: 500, stock: 10 });
    const ok = await sell({ items: [{ productId: rice, quantity: 0.25 }], expectedGrandTotalPaise: 1500 });
    expect(ok.status).toBe(201);
    expect(await stockOf(rice)).toBe(9.75);
    const bad = await sell({ items: [{ productId: diya, quantity: 1.5 }], expectedGrandTotalPaise: 750 });
    expect(bad.body.error.code).toBe('WHOLE_QUANTITY');
  });

  it('keeps the price and name used at the time of sale', async () => {
    const id = await product({ price: 2550, stock: 10, name: 'Old name' });
    const sale = await sell({ items: [{ productId: id, quantity: 1 }], expectedGrandTotalPaise: 2550 });
    await request(app)
      .patch(`/api/products/${id}`)
      .set(as('owner'))
      .send({ name: 'New name', sellingPricePaise: 9999 })
      .expect(200);
    const res = await request(app).get(`/api/sales/${sale.body.sale.id}`).set(as('billing_staff'));
    expect(res.body.sale.items[0]).toMatchObject({ name: 'Old name', unitPricePaise: 2550 });
  });

  it('records cash received and change, and UPI references', async () => {
    const id = await product({ price: 4550, stock: 10 });
    const cash = await sell({
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 4550,
      payment: { method: 'cash', cashReceivedPaise: 10_000 },
    });
    expect(cash.body.sale).toMatchObject({ cashReceivedPaise: 10_000, changePaise: 5450 });

    const short = await sell({
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 4550,
      payment: { method: 'cash', cashReceivedPaise: 4000 },
    });
    expect(short.body.error.code).toBe('CASH_TOO_LOW');

    const upi = await sell({
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 4550,
      payment: { method: 'upi', reference: '412345678901' },
    });
    expect(upi.body.sale.payments).toEqual([
      { method: 'upi', amountPaise: 4550, reference: '412345678901' },
    ]);
  });
});

describe('protection against double billing', () => {
  it('returns the same bill when the same submit is repeated', async () => {
    const id = await product({ price: 100, stock: 10 });
    const body = {
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 100,
      idempotencyKey: randomUUID(),
    };
    const first = await sell(body);
    const second = await sell(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.sale.id).toBe(first.body.sale.id);
    expect(await Sale.countDocuments()).toBe(1);
    expect(await stockOf(id)).toBe(9);
  });

  it('creates one bill when a double-click sends two requests at once', async () => {
    const id = await product({ price: 100, stock: 1 });
    const body = {
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 100,
      idempotencyKey: randomUUID(),
    };
    const results = await Promise.all([sell(body), sell(body), sell(body)]);
    // All of them report the same saved bill, none an error, even with the last item.
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.body.sale.id)).size).toBe(1);
    expect(await Sale.countDocuments()).toBe(1);
    expect(await stockOf(id)).toBe(0);
    expect(await StockMovement.countDocuments({ movementType: 'sale' })).toBe(1);
  });
});

describe('stock checks', () => {
  it('refuses to sell more than is in stock and changes nothing', async () => {
    const plenty = await product({ price: 100, stock: 10 });
    const scarce = await product({ price: 100, stock: 1, name: 'Kalash' });
    const res = await sell({
      items: [
        { productId: plenty, quantity: 3 },
        { productId: scarce, quantity: 2 },
      ],
      expectedGrandTotalPaise: 500,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.message).toContain('Kalash');
    // The first item was not taken out of stock either.
    expect(await stockOf(plenty)).toBe(10);
    expect(await Sale.countDocuments()).toBe(0);
    expect(await StockMovement.countDocuments({ movementType: 'sale' })).toBe(0);
  });

  it('lets only one of two counters sell the last item', async () => {
    const id = await product({ price: 100, stock: 1 });
    const body = { items: [{ productId: id, quantity: 1 }], expectedGrandTotalPaise: 100 };
    const results = await Promise.all([sell(body), sell(body, 'manager')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf(id)).toBe(0);
  });

  it('refuses deactivated products', async () => {
    const id = await product({ price: 100, stock: 10 });
    await request(app).patch(`/api/products/${id}`).set(as('owner')).send({ active: false });
    const res = await sell({ items: [{ productId: id, quantity: 1 }], expectedGrandTotalPaise: 100 });
    expect(res.body.error.code).toBe('PRODUCT_INACTIVE');
  });
});

describe('prices come from the server', () => {
  it('refuses the sale if the price changed after the item was scanned', async () => {
    const id = await product({ price: 2550, stock: 10 });
    await request(app)
      .patch(`/api/products/${id}`)
      .set(as('owner'))
      .send({ sellingPricePaise: 3000 });
    const res = await sell({ items: [{ productId: id, quantity: 1 }], expectedGrandTotalPaise: 2550 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRICE_CHANGED');
    expect(await stockOf(id)).toBe(10);
  });

  it('does not accept prices or totals from the browser', async () => {
    const id = await product({ price: 2550, stock: 10 });
    const res = await request(app)
      .post('/api/sales')
      .set(as('billing_staff'))
      .send({
        items: [{ productId: id, quantity: 1, unitPricePaise: 1 }],
        expectedGrandTotalPaise: 1,
        idempotencyKey: randomUUID(),
        payment: { method: 'cash' },
      });
    expect(res.status).toBe(400);
  });
});

describe('discount rules', () => {
  it('stops billing staff from giving a discount unless the owner allows it', async () => {
    const id = await product({ price: 1000, stock: 10 });
    const body = { items: [{ productId: id, quantity: 1 }], discountPercent: 5, expectedGrandTotalPaise: 950 };
    expect((await sell(body)).body.error.code).toBe('DISCOUNT_NOT_ALLOWED');

    await request(app)
      .patch('/api/settings')
      .set(as('owner'))
      .send({ billingStaffCanDiscount: true })
      .expect(200);
    expect((await sell(body)).status).toBe(201);
  });

  it('enforces the maximum discount', async () => {
    await request(app).patch('/api/settings').set(as('owner')).send({ maxDiscountPercent: 15 });
    const id = await product({ price: 1000, stock: 10 });
    const res = await sell(
      { items: [{ productId: id, quantity: 1 }], discountPercent: 15.01, expectedGrandTotalPaise: 850 },
      'manager',
    );
    expect(res.body.error.code).toBe('DISCOUNT_TOO_HIGH');
    const ok = await sell(
      { items: [{ productId: id, quantity: 1 }], discountPercent: 15, expectedGrandTotalPaise: 850 },
      'manager',
    );
    expect(ok.status).toBe(201);
  });

  it.each([-1, 100.5, 10.555, '10', null])('rejects discount %j', async (discountPercent) => {
    const id = await product({ price: 1000, stock: 10 });
    const res = await request(app)
      .post('/api/sales')
      .set(as('owner'))
      .send({
        items: [{ productId: id, quantity: 1 }],
        discountPercent,
        expectedGrandTotalPaise: 1000,
        idempotencyKey: randomUUID(),
        payment: { method: 'cash' },
      });
    expect(res.status).toBe(400);
  });

  it('records who gave a discount', async () => {
    const id = await product({ price: 1000, stock: 10 });
    await sell(
      { items: [{ productId: id, quantity: 1 }], discountPercent: 10, expectedGrandTotalPaise: 900 },
      'manager',
    );
    const log = await AuditLog.findOne({ action: 'sale.create' }).lean();
    expect(log).toMatchObject({ actorName: 'manager' });
    expect(log?.details).toMatchObject({ discountPercent: 10, discountAmountPaise: 100 });
  });
});

describe('other checks', () => {
  it('rejects an empty bill and bad quantities', async () => {
    const id = await product({ price: 100, stock: 10 });
    for (const items of [[], [{ productId: id, quantity: 0 }], [{ productId: id, quantity: -1 }]]) {
      expect((await sell({ items, expectedGrandTotalPaise: 0 })).status).toBe(400);
    }
  });

  it('gives a quote without saving anything', async () => {
    const id = await product({ price: 2550, stock: 3 });
    const res = await request(app)
      .post('/api/sales/quote')
      .set(as('manager'))
      .send({ items: [{ productId: id, quantity: 4 }], discountPercent: 10 });
    expect(res.body.quote).toMatchObject({
      subtotalPaise: 10_200,
      discountAmountPaise: 1020,
      grandTotalPaise: 9180,
      items: [{ enoughStock: false, inStock: 3 }],
    });
    expect(await Sale.countDocuments()).toBe(0);
  });

  it('requires sign-in', async () => {
    expect((await request(app).post('/api/sales').send({})).status).toBe(401);
  });
});
