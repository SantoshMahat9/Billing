import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Customer } from '../src/models/Customer.js';
import { Product } from '../src/models/Product.js';
import { Sale } from '../src/models/Sale.js';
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

describe('split payments', () => {
  it('takes part cash and part UPI on one bill, without a customer', async () => {
    const res = await sell(5, split(30_000, 20_000, 'UPI-881'));
    expect(res.status).toBe(201);
    expect(res.body.sale).toMatchObject({
      paymentMethod: 'mixed',
      grandTotalPaise: 50_000,
      paidAmountPaise: 50_000,
      dueAmountPaise: 0,
      payments: [
        { method: 'cash', amountPaise: 30_000, reference: null },
        { method: 'upi', amountPaise: 20_000, reference: 'UPI-881' },
      ],
    });
    expect(await stock()).toBe(95);
    const audit = await AuditLog.findOne({ action: 'sale.create' });
    expect(audit!.details).toMatchObject({ paymentMethod: 'mixed', dueAmountPaise: 0 });
  });

  it('puts the unpaid part on the customer\'s Udhar', async () => {
    const verma = await customer();
    const res = await sell(8, split(50_000, 0), { customerId: verma });
    expect(res.status).toBe(201);
    expect(res.body.sale).toMatchObject({
      paymentMethod: 'mixed',
      paidAmountPaise: 50_000,
      dueAmountPaise: 30_000,
      payments: [{ method: 'cash', amountPaise: 50_000 }],
    });
    expect(res.body.customerBalancePaise).toBe(30_000);
    expect(await balance(verma)).toBe(30_000);

    const ledger = await request(app).get(`/api/customers/${verma}/ledger`).set(as('billing_staff'));
    expect(ledger.body.entries).toEqual([
      expect.objectContaining({ type: 'sale', method: 'mixed', billTotalPaise: 80_000, debitPaise: 30_000, balancePaise: 30_000 }),
    ]);
  });

  it('names a bill paid one way after that way', async () => {
    const verma = await customer();
    expect((await sell(1, split(10_000, 0))).body.sale).toMatchObject({ paymentMethod: 'cash', dueAmountPaise: 0 });
    expect((await sell(1, split(0, 10_000))).body.sale).toMatchObject({ paymentMethod: 'upi', payments: [{ method: 'upi' }] });
    const allUdhar = (await sell(1, split(0, 0), { customerId: verma })).body.sale;
    expect(allUdhar).toMatchObject({ paymentMethod: 'credit', payments: [], dueAmountPaise: 10_000 });
    // A UPI reference is kept only when something was paid by UPI.
    expect((await sell(1, split(10_000, 0, 'IGNORED'))).body.sale.payments).toEqual([
      { method: 'cash', amountPaise: 10_000, reference: null },
    ]);
  });

  it('needs a customer for any Udhar part, and refuses paying more than the bill', async () => {
    const before = await stock();
    const walkIn = await sell(3, split(10_000, 10_000));
    expect(walkIn.status).toBe(400);
    expect(walkIn.body.error.code).toBe('CUSTOMER_REQUIRED');

    const tooMuch = await sell(3, split(20_000, 15_000));
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error.code).toBe('PAYMENT_MORE_THAN_TOTAL');

    const bad = await sell(1, { method: 'split', cashPaise: -100, upiPaise: 0 });
    expect(bad.status).toBe(400);
    const fraction = await sell(1, { method: 'split', cashPaise: 50.5, upiPaise: 0 });
    expect(fraction.status).toBe(400);

    const verma = await customer();
    await Customer.updateOne({ _id: verma }, { active: false });
    const inactive = await sell(3, split(10_000, 0), { customerId: verma });
    expect(inactive.body.error.code).toBe('CUSTOMER_INACTIVE');

    expect(await stock()).toBe(before);
    expect(await Sale.countDocuments()).toBe(0);
    expect(await balance(verma)).toBe(0);
  });

  it('saves once when the same split bill is sent twice', async () => {
    const verma = await customer();
    const key = randomUUID();
    const [a, b] = await Promise.all([
      sell(4, split(10_000, 10_000), { customerId: verma }, 'billing_staff', key),
      sell(4, split(10_000, 10_000), { customerId: verma }, 'billing_staff', key),
    ]);
    expect([a.body.sale.id, b.body.sale.id]).toEqual([a.body.sale.id, a.body.sale.id]);
    expect(await Sale.countDocuments()).toBe(1);
    expect(await balance(verma)).toBe(20_000);
    expect(await stock()).toBe(96);
  });
});

describe('split bills in reports, history, returns and the PDF', () => {
  it('counts each part under the way it was paid', async () => {
    const verma = await customer();
    await sell(5, split(30_000, 20_000)); // ₹300 cash + ₹200 UPI
    await sell(8, split(50_000, 0), { customerId: verma }); // ₹500 cash + ₹300 Udhar
    await sell(1, { method: 'upi' }); // ₹100 UPI
    await sell(2, { method: 'credit' }, { customerId: verma }); // ₹200 Udhar

    const now = new Date();
    const range = { from: new Date(now.getTime() - 3_600_000).toISOString(), to: new Date(now.getTime() + 3_600_000).toISOString() };
    const report = await request(app).get('/api/reports/sales').query(range).set(as('manager'));
    expect(report.body.totals).toMatchObject({
      bills: 4,
      salesPaise: 160_000,
      cashSalesPaise: 80_000,
      upiSalesPaise: 30_000,
      udharSalesPaise: 50_000,
      cashInPaise: 80_000,
      upiInPaise: 30_000,
    });
    const t = report.body.totals;
    expect(t.cashSalesPaise + t.upiSalesPaise + t.udharSalesPaise).toBe(t.salesPaise);

    const bills = async (method: string) =>
      (await request(app).get('/api/sales').query({ method }).set(as('manager'))).body.sales.map((s: { grandTotalPaise: number }) => s.grandTotalPaise).sort();
    expect(await bills('cash')).toEqual([50_000, 80_000]);
    expect(await bills('upi')).toEqual([10_000, 50_000]);
    expect(await bills('credit')).toEqual([20_000, 80_000]);
    expect(await bills('mixed')).toEqual([50_000, 80_000]);
  });

  it('can take a return off the Udhar of a part-paid bill, but not more than is owed', async () => {
    const verma = await customer();
    const sale = (await sell(8, split(50_000, 0), { customerId: verma })).body.sale; // ₹300 Udhar
    const giveBack = (quantity: number) =>
      request(app)
        .post('/api/returns')
        .set(as('manager'))
        .send({
          idempotencyKey: randomUUID(),
          saleId: sale.id,
          items: [{ productId: diya, quantity, restock: true }],
          reason: 'Extra pieces',
          refundMethod: 'udhar',
        });
    expect((await giveBack(2)).status).toBe(201);
    expect(await balance(verma)).toBe(10_000);
    const tooMuch = await giveBack(2);
    expect(tooMuch.body.error.code).toBe('REFUND_MORE_THAN_DUE');
    expect(await balance(verma)).toBe(10_000);
  });

  it('prints a split bill as a PDF in English and Hindi', async () => {
    const verma = await customer();
    const sale = (await sell(8, split(30_000, 20_000, 'UPI-1'), { customerId: verma })).body.sale;
    for (const lang of ['en', 'hi']) {
      const pdf = await request(app).get(`/api/sales/${sale.id}/invoice.pdf?lang=${lang}`).set(as('billing_staff'));
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
    }
  });
});
