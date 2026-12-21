import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { Customer } from '../src/models/Customer.js';
import { UdharEntry } from '../src/models/UdharEntry.js';
import { User } from '../src/models/User.js';
import type { LedgerEntry } from '../src/services/customers.js';
import { statementPeriod } from '../src/services/statement.js';
import { createUser } from '../src/services/users.js';
import { shopToday } from '../src/utils/dates.js';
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
const day = (offset: number) => shopToday('Asia/Kolkata', new Date(Date.now() + offset * 86_400_000));

async function newCustomer(body: object = {}) {
  const res = await request(app).post('/api/customers').set(as('owner')).send({ name: 'Ramesh Ji', ...body });
  expect(res.status).toBe(201);
  return res.body.customer.id as string;
}

const give = (id: string, body: object = {}, role: Role = 'manager') =>
  request(app)
    .post(`/api/customers/${id}/udhar`)
    .set(as(role))
    .send({ amountPaise: 50_000, method: 'cash', note: 'Cash lent', idempotencyKey: randomUUID(), ...body });

const pay = (id: string, amountPaise: number, method = 'cash') =>
  request(app)
    .post(`/api/customers/${id}/payments`)
    .set(as('manager'))
    .send({ amountPaise, method, idempotencyKey: randomUUID() });

const payBy = (id: string, payByDate: unknown, role: Role = 'manager') =>
  request(app).patch(`/api/customers/${id}/pay-by`).set(as(role)).send({ payByDate });

const get = async (path: string, role: Role = 'owner') => (await request(app).get(path).set(as(role)).expect(200)).body;
const getPdf = (path: string, role: Role = 'owner') =>
  request(app)
    .get(path)
    .set(as(role))
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

async function sellOnUdhar(customerId: string, pricePaise: number) {
  const product = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({ name: 'Item', unit: 'piece', purchasePricePaise: 1, sellingPricePaise: pricePaise, openingStock: 10 });
  return request(app)
    .post('/api/sales')
    .set(as('manager'))
    .send({
      idempotencyKey: randomUUID(),
      customerId,
      items: [{ productId: product.body.product.id, quantity: 1 }],
      expectedGrandTotalPaise: pricePaise,
      payment: { method: 'credit' },
    });
}

describe('Udhar without a bill', () => {
  it('adds to the balance, with its own number, on the account and in the audit log', async () => {
    const id = await newCustomer({ openingBalancePaise: 1000 });
    const res = await give(id);
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({ entryNumber: 'UDH-000001', amountPaise: 50_000, method: 'cash', note: 'Cash lent' });
    expect(res.body.customer.balancePaise).toBe(51_000);

    await sellOnUdhar(id, 2000);
    await pay(id, 40_000).expect(201);
    const ledger = await get(`/api/customers/${id}/ledger`);
    expect(ledger.calculatedBalancePaise).toBe(13_000);
    expect(ledger.balancePaise).toBe(13_000);
    expect(ledger.entries.map((e: { type: string }) => e.type)).toEqual(['payment', 'sale', 'udhar', 'opening']);
    expect(ledger.entries[2]).toMatchObject({ reference: 'UDH-000001', note: 'Cash lent', debitPaise: 50_000, balancePaise: 51_000 });

    const { logs } = await get('/api/audit-logs?limit=20');
    expect(JSON.stringify(logs)).toContain('customer.udhar');
  });

  it('needs an amount, a reason and a known way of giving', async () => {
    const id = await newCustomer();
    for (const bad of [{ amountPaise: 0 }, { amountPaise: 10.5 }, { note: '  ' }, { note: undefined }, { method: 'bank' }]) {
      expect((await give(id, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await UdharEntry.countDocuments()).toBe(0);
  });

  it('is only for people who handle Udhar money', async () => {
    const id = await newCustomer();
    expect((await give(id, {}, 'billing_staff')).status).toBe(403);
    expect((await payBy(id, day(1), 'billing_staff')).status).toBe(403);
  });

  it('is recorded once when the button is pressed three times', async () => {
    const id = await newCustomer();
    const idempotencyKey = randomUUID();
    const results = await Promise.all([1, 2, 3].map(() => give(id, { idempotencyKey })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await UdharEntry.countDocuments()).toBe(1);
    expect((await Customer.findById(id))!.balancePaise).toBe(50_000);
  });

  it('keeps to the Udhar limit, also when two are given at once, and refuses a deactivated customer', async () => {
    const id = await newCustomer({ creditLimitPaise: 80_000 });
    const results = await Promise.all([give(id), give(id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('CREDIT_LIMIT');
    expect((await Customer.findById(id))!.balancePaise).toBe(50_000);
    expect((await sellOnUdhar(id, 40_000)).body.error.code).toBe('CREDIT_LIMIT');

    await request(app).patch(`/api/customers/${id}`).set(as('owner')).send({ active: false }).expect(200);
    expect((await give(id, { amountPaise: 100 })).body.error.code).toBe('CUSTOMER_INACTIVE');
    expect((await give('0123456789abcdef01234567')).status).toBe(404);
  });

  it('takes lent cash and UPI off the money that came in, but not "other"', async () => {
    const id = await newCustomer();
    await give(id, { amountPaise: 50_000, method: 'cash' }).expect(201);
    await give(id, { amountPaise: 7_000, method: 'upi' }).expect(201);
    await give(id, { amountPaise: 900, method: 'other' }).expect(201);
    await pay(id, 57_000, 'cash').expect(201);
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const report = await get(`/api/reports/sales?from=${from}&to=${to}`);
    expect(report.totals).toMatchObject({
      udharLentPaise: 57_900,
      cashInPaise: 7_000,
      upiInPaise: -7_000,
      udharSalesPaise: 0,
      netSalesPaise: 0,
      profitPaise: 0,
    });
    expect(report.rows).toHaveLength(1);
  });
});

describe('promised payment date', () => {
  it('is set, changed and taken off by hand, and kept after a part payment', async () => {
    const id = await newCustomer({ openingBalancePaise: 1000 });
    expect((await payBy(id, day(3))).body.customer.payByDate).toBe(day(3));
    await pay(id, 400).expect(201);
    expect((await get(`/api/customers/${id}`)).customer.payByDate).toBe(day(3));
    expect((await payBy(id, null)).body.customer.payByDate).toBeNull();
  });

  it('refuses a past or impossible date, and a customer who owes nothing', async () => {
    const id = await newCustomer({ openingBalancePaise: 1000 });
    expect((await payBy(id, day(-1))).body.error.code).toBe('DATE_IN_PAST');
    for (const bad of ['2027-02-30', '31-12-2027', '', 5]) expect((await payBy(id, bad)).status, String(bad)).toBe(400);
    expect((await payBy(id, day(0))).status).toBe(200);
    expect((await payBy(await newCustomer(), day(1))).body.error.code).toBe('NOTHING_DUE');
    expect((await payBy('0123456789abcdef01234567', day(1))).status).toBe(404);
  });

  it('is taken off when the Udhar is cleared by a payment or a return', async () => {
    const paid = await newCustomer({ openingBalancePaise: 1000 });
    await payBy(paid, day(1)).expect(200);
    expect((await pay(paid, 1000)).body.customer.payByDate).toBeNull();

    const returned = await newCustomer();
    const { sale } = (await sellOnUdhar(returned, 2000)).body;
    await payBy(returned, day(1)).expect(200);
    await request(app)
      .post('/api/returns')
      .set(as('owner'))
      .send({
        saleId: sale.id,
        items: [{ productId: sale.items[0].productId, quantity: 1, restock: true }],
        refundMethod: 'udhar',
        idempotencyKey: randomUUID(),
        reason: 'Not needed',
      })
      .expect(201);
    expect((await get(`/api/customers/${returned}`)).customer).toMatchObject({ balancePaise: 0, payByDate: null });
  });

  it('lists who should pay today and who is late, the longest wait first', async () => {
    const make = async (name: string, offset: number | null, openingBalancePaise: number) => {
      const id = await newCustomer({ name, openingBalancePaise });
      if (offset !== null) await Customer.updateOne({ _id: id }, { payByDate: day(offset) });
    };
    await make('Late a little', -1, 300);
    await make('Late a lot', -40, 100);
    await make('Today', 0, 1000);
    await make('Tomorrow', 1, 5000);
    await make('No date', null, 7000);
    await make('Owes nothing', -5, 0);

    const names = async (query: string) =>
      (await get(`/api/customers?${query}`, 'billing_staff')).customers.map((c: { name: string }) => c.name);
    expect(await names('payBy=late')).toEqual(['Late a lot', 'Late a little']);
    expect(await names('payBy=today')).toEqual(['Today']);
    const all = await get('/api/customers');
    expect(all).toMatchObject({
      totalDuePaise: 13_400,
      customersWithDue: 5,
      payToday: { customers: 1, duePaise: 1000 },
      payLate: { customers: 2, duePaise: 400 },
    });
  });
});

describe('account statement', () => {
  it('is a PDF in both languages that anyone who sees the account can open', async () => {
    const id = await newCustomer({ name: 'रमेश जी', openingBalancePaise: 1000 });
    await give(id, { note: 'शादी के लिए नकद' }).expect(201);
    for (const lang of ['en', 'hi']) {
      const res = await getPdf(`/api/customers/${id}/statement.pdf?lang=${lang}`, 'billing_staff');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
    expect((await getPdf('/api/customers/0123456789abcdef01234567/statement.pdf')).status).toBe(404);
  });

  it('carries the earlier balance forward and stops at the end of the period', async () => {
    const at = (d: string) => new Date(`2026-01-${d}T00:00:00Z`);
    const entry = (date: Date, debitPaise: number, creditPaise: number, balancePaise: number): LedgerEntry => ({
      type: 'udhar', date, reference: null, id: null, method: null, billTotalPaise: null, note: null, debitPaise, creditPaise, balancePaise,
    });
    const newestFirst = [entry(at('20'), 0, 50, 350), entry(at('10'), 300, 0, 400), entry(at('05'), 100, 0, 100)];
    expect(statementPeriod(newestFirst, {})).toMatchObject({ openingPaise: 0, addedPaise: 400, paidPaise: 50, closingPaise: 350 });
    const middle = statementPeriod(newestFirst, { from: at('10'), to: at('20') });
    expect(middle).toMatchObject({ openingPaise: 100, addedPaise: 300, paidPaise: 0, closingPaise: 400 });
    expect(middle.entries).toHaveLength(1);
    expect(statementPeriod(newestFirst, { from: at('25') })).toMatchObject({ openingPaise: 350, entries: [], closingPaise: 350 });
    expect(statementPeriod(newestFirst, { to: at('02') })).toMatchObject({ openingPaise: 0, entries: [], closingPaise: 0 });
  });

  it('refuses an end before the start, and spreads a long account over pages', async () => {
    const id = await newCustomer();
    const q = (from: string, to: string) => `/api/customers/${id}/statement.pdf?from=${from}&to=${to}`;
    expect((await getPdf(q('2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z'))).status).toBe(400);
    expect((await getPdf(q('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'))).status).toBe(200);
    const owner = await User.findOne({ username: 'owner' });
    await UdharEntry.insertMany(
      Array.from({ length: 90 }, (_, i) => ({
        entryNumber: `UDH-${i}`, idempotencyKey: `key-${i}`, customerId: id, amountPaise: 100, method: 'cash',
        note: 'A long note that needs more than one line on the paper', createdBy: owner!._id, createdByName: 'owner',
      })),
    );
    const res = await getPdf(`/api/customers/${id}/statement.pdf`);
    const pages = ((res.body as Buffer).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    expect(pages).toBeGreaterThan(3);
  });
});
