import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { Customer } from '../src/models/Customer.js';
import { Product } from '../src/models/Product.js';
import { Sale } from '../src/models/Sale.js';
import { computeBill } from '../src/services/billing.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

// Split bills: part cash, part UPI, and part paid with the rest as Udhar.

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let tokens: Record<Role, string>;
let diya: string;

const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'set-below', JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256' });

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
    return (await request(app).post('/api/auth/login').send({ username, password: 'password-123' })).body.token as string;
  };
  tokens = {
    owner: await signIn('owner', 'owner'),
    manager: await signIn('manager', 'manager'),
    billing_staff: await signIn('billing_staff', 'billing_staff'),
  };
  // ₹100 each
  diya = (
    await request(app)
      .post('/api/products')
      .set(as('owner'))
      .send({ name: 'Brass Diya', unit: 'piece', purchasePricePaise: 6000, sellingPricePaise: 10_000, openingStock: 100 })
  ).body.product.id;
});

const as = (who: Role) => ({ Authorization: `Bearer ${tokens[who]}` });

async function customer(name = 'Verma Traders') {
  return (await request(app).post('/api/customers').set(as('owner')).send({ name })).body.customer.id as string;
}

/** A bill of `quantity` diyas (₹100 each) paid with `payment`. */
function sell(quantity: number, payment: object, extra: object = {}, who: Role = 'billing_staff', key = randomUUID()) {
  return request(app)
    .post('/api/sales')
    .set(as(who))
    .send({
      idempotencyKey: key,
      items: [{ productId: diya, quantity }],
      expectedGrandTotalPaise: quantity * 10_000,
      payment,
      ...extra,
    });
}

const split = (cashPaise: number, upiPaise: number, upiReference?: string) => ({
  method: 'split',
  cashPaise,
  upiPaise,
  ...(upiReference && { upiReference }),
});
const stock = async () => (await Product.findById(diya))!.stockMilli / 1000;
const balance = async (id: string) => (await Customer.findById(id))!.balancePaise;

const settings = (body: object) => request(app).patch('/api/settings').set(as('owner')).send(body);
const permissions = async (who: Role) =>
  (await request(app).get('/api/auth/me').set(as(who))).body.permissions as string[];
const giveBack = (saleId: string, quantity: number, who: Role = 'manager', extra: object = {}) =>
  request(app)
    .post('/api/returns')
    .set(as(who))
    .send({
      idempotencyKey: randomUUID(),
      saleId,
      items: [{ productId: diya, quantity, restock: true }],
      reason: 'Cracked',
      refundMethod: 'cash',
      ...extra,
    });

describe('what billing staff may do', () => {
  it('starts as it always was: Udhar yes, returns and old bills no', async () => {
    const staff = await permissions('billing_staff');
    expect(staff).toContain('udhar:give');
    for (const p of ['returns:create', 'sales:reprint', 'discount:apply']) expect(staff).not.toContain(p);
    expect((await settings({ roundBills: 'yes' })).status).toBe(400);
    expect((await request(app).patch('/api/settings').set(as('manager')).send({ billingStaffCanReturn: true })).status).toBe(403);
  });

  it('cannot give Udhar, whole or part, once the owner turns it off; managers still can', async () => {
    const verma = await customer();
    await settings({ billingStaffCanGiveUdhar: false }).expect(200);
    for (const payment of [{ method: 'credit' }, split(5_000, 0)]) {
      const res = await sell(1, payment, { customerId: verma });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('UDHAR_NOT_ALLOWED');
    }
    expect(await balance(verma)).toBe(0);
    expect(await stock()).toBe(100);
    expect((await sell(1, split(5_000, 5_000), { customerId: verma })).status).toBe(201);
    expect((await sell(1, { method: 'credit' }, { customerId: verma }, 'manager')).status).toBe(201);
    expect(await balance(verma)).toBe(10_000);
  });

  it('can look up any bill and take returns once the owner allows it', async () => {
    const sale = (await sell(2, { method: 'cash' }, {}, 'manager')).body.sale;
    expect((await giveBack(sale.id, 1, 'billing_staff')).status).toBe(403);
    expect((await request(app).get('/api/sales').set(as('billing_staff'))).status).toBe(403);
    await settings({ billingStaffCanReturn: true }).expect(200);
    expect((await request(app).get('/api/sales').set(as('billing_staff'))).body.total).toBe(1);
    expect((await giveBack(sale.id, 1, 'billing_staff')).status).toBe(201);
    expect((await request(app).get('/api/purchases').set(as('billing_staff'))).status).toBe(403);
  });
});

describe('Udhar limit', () => {
  const limit = (id: string, creditLimitPaise: number | null, who: Role = 'manager') =>
    request(app).patch(`/api/customers/${id}`).set(as(who)).send({ creditLimitPaise });

  it('stops a bill that would go past it, for everyone, and allows one that reaches it', async () => {
    const verma = await customer();
    await limit(verma, 30_000).expect(200);
    expect((await sell(2, { method: 'credit' }, { customerId: verma })).status).toBe(201);
    for (const who of ['billing_staff', 'owner'] as const) {
      const res = await sell(2, { method: 'credit' }, { customerId: verma }, who);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CREDIT_LIMIT');
    }
    expect((await sell(2, split(9_999, 0), { customerId: verma })).status).toBe(409);
    expect((await sell(2, split(10_000, 0), { customerId: verma })).status).toBe(201);
    expect(await balance(verma)).toBe(30_000);
    expect(await stock()).toBe(96);
    expect((await sell(1, { method: 'cash' }, { customerId: verma })).status).toBe(201); // paying now is always fine
    await limit(verma, null).expect(200);
    expect((await sell(1, { method: 'credit' }, { customerId: verma })).status).toBe(201);
    await limit(verma, 0).expect(200);
    expect((await sell(1, { method: 'credit' }, { customerId: verma })).status).toBe(409);
  });

  it('holds when several counters bill the same customer at once', async () => {
    const verma = await customer();
    await limit(verma, 30_000).expect(200);
    const results = await Promise.all(Array.from({ length: 5 }, () => sell(1, { method: 'credit' }, { customerId: verma })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await balance(verma)).toBe(30_000);
  });

  it('is set only by people who handle Udhar', async () => {
    const verma = await customer();
    expect((await limit(verma, 5_000, 'billing_staff')).status).toBe(403);
    expect((await limit(verma, -1)).status).toBe(400);
    expect((await limit(verma, 10.5)).status).toBe(400);
    const rename = await request(app).patch(`/api/customers/${verma}`).set(as('billing_staff')).send({ name: 'Verma & Sons' });
    expect(rename.status).toBe(200);
    const add = (who: Role) => request(app).post('/api/customers').set(as(who)).send({ name: 'New', creditLimitPaise: 5_000 });
    expect((await add('billing_staff')).status).toBe(403);
    expect((await add('manager')).body.customer.creditLimitPaise).toBe(5_000);
  });
});

describe('rounding bills to whole rupees', () => {
  it('rounds 50 paise up, never to nothing, and only when asked', () => {
    const total = (paise: number, round?: boolean) => {
      const bill = computeBill([{ quantityMilli: 1000, unitPricePaise: paise }], 0, round);
      expect(bill.subtotalPaise - bill.discountAmountPaise + bill.roundOffPaise).toBe(bill.grandTotalPaise);
      return bill.grandTotalPaise;
    };
    expect([1_049, 1_050, 1_099, 1_100, 49, 50, 0].map((p) => total(p, true))).toEqual([1_000, 1_100, 1_100, 1_100, 49, 100, 0]);
    expect(total(1_049)).toBe(1_049);
  });

  it('is saved on the bill, in the reports and the PDF, and refunds add up to what was paid', async () => {
    // 3 × ₹100 less 5.13% = ₹284.61
    const body = { discountPercent: 5.13 };
    const before = await sell(3, { method: 'cash' }, { ...body, expectedGrandTotalPaise: 28_461 }, 'manager');
    expect(before.body.sale).toMatchObject({ grandTotalPaise: 28_461, roundOffPaise: 0 });

    await settings({ roundBills: true }).expect(200);
    const quote = await request(app)
      .post('/api/sales/quote')
      .set(as('manager'))
      .send({ items: [{ productId: diya, quantity: 3 }], ...body });
    expect(quote.body.quote).toMatchObject({ roundOffPaise: 39, grandTotalPaise: 28_500 });
    // A counter still showing the unrounded total is told to refresh.
    const stale = await sell(3, { method: 'cash' }, { ...body, expectedGrandTotalPaise: 28_461 }, 'manager');
    expect(stale.body.error.code).toBe('PRICE_CHANGED');
    const sale = (await sell(3, split(20_000, 8_500), { ...body, expectedGrandTotalPaise: 28_500 }, 'manager')).body.sale;
    expect(sale).toMatchObject({ roundOffPaise: 39, grandTotalPaise: 28_500, paidAmountPaise: 28_500, dueAmountPaise: 0 });

    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();
    const { totals } = (await request(app).get('/api/reports/sales').query({ from, to }).set(as('owner'))).body;
    expect(totals.roundOffPaise).toBe(39);
    expect(totals.subtotalPaise - totals.discountPaise + totals.roundOffPaise).toBe(totals.salesPaise);
    for (const lang of ['en', 'hi']) {
      const pdf = await request(app).get(`/api/sales/${sale.id}/invoice.pdf`).query({ lang }).set(as('owner'));
      expect(pdf.status).toBe(200);
    }

    // One diya is ₹94.87: ₹95, ₹95, then exactly what is left.
    const refunds = [];
    for (let i = 0; i < 3; i++) refunds.push((await giveBack(sale.id, 1)).body.return.refundPaise);
    expect(refunds).toEqual([9_500, 9_500, 9_500]);
    // The bill made before rounding was on is refunded to the paisa.
    expect((await giveBack(before.body.sale.id, 1)).body.return.refundPaise).toBe(9_487);
    expect((await giveBack(before.body.sale.id, 2)).body.return.refundPaise).toBe(28_461 - 9_487);
  });

  it('never gives a line a negative refund', async () => {
    const cheap = (
      await request(app)
        .post('/api/products')
        .set(as('owner'))
        .send({ name: 'Wick', unit: 'piece', purchasePricePaise: 5, sellingPricePaise: 10, openingStock: 100 })
    ).body.product.id;
    await settings({ roundBills: true }).expect(200);
    const items = [
      { productId: diya, quantity: 1 },
      { productId: cheap, quantity: 1 },
    ];
    const sale = (
      await sell(1, { method: 'cash' }, { items, discountPercent: 0.3, expectedGrandTotalPaise: 10_000 }, 'manager')
    ).body.sale;
    const res = await giveBack(sale.id, 1, 'manager', { items: items.map((i) => ({ ...i, restock: true })) });
    expect(res.body.return.refundPaise).toBe(10_000);
    for (const item of res.body.return.items) expect(item.refundPaise).toBeGreaterThanOrEqual(0);
  });
});
