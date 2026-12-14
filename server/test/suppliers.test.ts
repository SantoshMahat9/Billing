import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Product } from '../src/models/Product.js';
import { Purchase } from '../src/models/Purchase.js';
import { Supplier } from '../src/models/Supplier.js';
import { SupplierPayment } from '../src/models/SupplierPayment.js';
import { createUser } from '../src/services/users.js';
import { resetDatabase } from './helpers.js';

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let auth: { Authorization: string };
let diya: string;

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
  app = createApp(
    loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'x', JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256' }),
  );
  await createUser({ username: 'manager', displayName: 'The manager', password: 'password-123', role: 'manager' });
  await createUser({ username: 'owner', displayName: 'The owner', password: 'password-123', role: 'owner' });
  const token = async (username: string) =>
    (await request(app).post('/api/auth/login').send({ username, password: 'password-123' })).body.token as string;
  auth = { Authorization: `Bearer ${await token('manager')}` };
  diya = (
    await request(app)
      .post('/api/products')
      .set({ Authorization: `Bearer ${await token('owner')}` })
      .send({ name: 'Diya', unit: 'piece', purchasePricePaise: 600, sellingPricePaise: 1000, openingStock: 0 })
      .expect(201)
  ).body.product.id;
});

const key = () => randomUUID();
const post = (path: string, body: object) => request(app).post(`/api${path}`).set(auth).send(body);
const get = (path: string) => request(app).get(`/api${path}`).set(auth);

const addSupplier = async (body: object = {}) =>
  (await post('/suppliers', { name: 'Shiv Traders', ...body }).expect(201)).body.supplier as { id: string };

/** 100 diyas at ₹5 = ₹500. */
const buy = (payment: object | undefined, extra: object = {}) =>
  post('/purchases', {
    idempotencyKey: key(),
    items: [{ productId: diya, quantity: 100, unitCostPaise: 500 }],
    ...(payment && { payment }),
    ...extra,
  });
const pay = (id: string, amountPaise: number, extra: object = {}) =>
  post(`/suppliers/${id}/payments`, { idempotencyKey: key(), amountPaise, method: 'cash', ...extra });
const owed = async (id: string) => (await Supplier.findById(id))!.balancePaise;

async function ledger(id: string) {
  const { body } = await get(`/suppliers/${id}/ledger`).expect(200);
  expect(body.calculatedBalancePaise, 'the account explains the balance').toBe(body.balancePaise);
  return body;
}

describe('purchases on account', () => {
  it('owe the supplier exactly what was not paid', async () => {
    const { id } = await addSupplier();
    const full = await buy({ paidPaise: 50_000, method: 'cash' }, { supplierId: id }).expect(201);
    expect(full.body.purchase).toMatchObject({ paidPaise: 50_000, duePaise: 0, paymentMethod: 'cash' });
    expect(await owed(id)).toBe(0);

    const part = await buy({ paidPaise: 20_000, method: 'bank', reference: 'NEFT 9' }, { supplierId: id }).expect(201);
    expect(part.body.purchase).toMatchObject({ duePaise: 30_000, paymentMethod: 'bank', paymentReference: 'NEFT 9' });
    expect(await owed(id)).toBe(30_000);

    // Nothing paid: no method is kept even if one was sent.
    const later = await buy({ paidPaise: 0, method: 'upi', reference: 'x' }, { supplierId: id }).expect(201);
    expect(later.body.purchase).toMatchObject({ paidPaise: 0, duePaise: 50_000, paymentMethod: null, paymentReference: '' });
    expect(await owed(id)).toBe(80_000);
    expect((await ledger(id)).entries).toHaveLength(3);
  });

  it('refuse bad payments and change nothing', async () => {
    const { id } = await addSupplier();
    const code = async (res: request.Test) => (await res).body.error?.code;
    expect(await code(buy({ paidPaise: 0 }))).toBe('SUPPLIER_REQUIRED');
    expect(await code(buy({ paidPaise: 49_999, method: 'cash' }))).toBe('SUPPLIER_REQUIRED');
    expect(await code(buy({ paidPaise: 50_001, method: 'cash' }, { supplierId: id }))).toBe('PURCHASE_OVERPAID');
    for (const payment of [
      undefined,
      { paidPaise: -1, method: 'cash' },
      { paidPaise: 0.5, method: 'cash' },
      { paidPaise: 100 },
      { paidPaise: 100, method: 'reduce' },
    ]) {
      expect((await buy(payment, { supplierId: id })).status, JSON.stringify(payment)).toBe(400);
    }
    expect(await owed(id)).toBe(0);
    expect(await Purchase.countDocuments()).toBe(0);
    expect((await Product.findById(diya))!.stockMilli).toBe(0);
  });

  it('add to the balance once when the same purchase is sent many times at once', async () => {
    const { id } = await addSupplier();
    const body = {
      idempotencyKey: key(),
      supplierId: id,
      items: [{ productId: diya, quantity: 100, unitCostPaise: 500 }],
      payment: { paidPaise: 0 },
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => post('/purchases', body)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => r.status < 300)).toBe(true);
    expect(await owed(id)).toBe(50_000);
    expect((await Product.findById(diya))!.stockMilli).toBe(100_000);
  });
});

describe('supplier payments', () => {
  it('reduce what is owed, numbered, with a running account', async () => {
    const { id } = await addSupplier({ openingBalancePaise: 10_000 });
    await buy({ paidPaise: 20_000, method: 'cash' }, { supplierId: id }).expect(201);
    expect(await owed(id)).toBe(40_000);

    const first = await pay(id, 15_000, { method: 'upi', reference: 'UPI-77', note: 'For Diwali stock' }).expect(201);
    expect(first.body.payment).toMatchObject({ paymentNumber: 'SPAY-000001', method: 'upi', amountPaise: 15_000 });
    expect(first.body.supplier.balancePaise).toBe(25_000);
    await pay(id, 5_000, { method: 'reduce', note: '10 broken, sent back' }).expect(201);
    await pay(id, 700, { method: 'increase', note: 'Cost typed too low' }).expect(201);

    const { entries } = await ledger(id);
    expect(entries.map((e: { type: string; balancePaise: number }) => [e.type, e.balancePaise])).toEqual([
      ['correction', 20_700],
      ['correction', 20_000],
      ['payment', 25_000],
      ['purchase', 40_000],
      ['opening', 10_000],
    ]);
    const actions = (await AuditLog.find({ entityType: 'supplier' }).sort({ createdAt: 1 })).map((a) => a.action);
    expect(actions).toEqual(['supplier.create', 'supplier.payment', 'supplier.correction', 'supplier.correction']);
  });

  it('refuse more than is owed, bad amounts, unexplained reductions and unknown suppliers', async () => {
    const { id } = await addSupplier({ openingBalancePaise: 10_000 });
    expect((await pay(id, 10_001)).body.error.code).toBe('SUPPLIER_OVERPAYMENT');
    expect((await pay(id, 0)).status).toBe(400);
    expect((await pay(id, -5)).status).toBe(400);
    expect((await pay(id, 10.5)).status).toBe(400);
    expect((await pay(id, 100, { method: 'credit' })).status).toBe(400);
    expect((await pay(id, 100, { method: 'reduce' })).status).toBe(400);
    expect((await pay(id, 100, { method: 'increase', note: '   ' })).status).toBe(400);
    expect((await pay(id, 10_001, { method: 'reduce', note: 'too much' })).body.error.code).toBe('SUPPLIER_OVERPAYMENT');
    expect((await pay('0123456789abcdef01234567', 100, { method: 'increase', note: 'x' })).status).toBe(404);
    expect((await pay('0123456789abcdef01234567', 100)).status).toBe(404);
    expect(await owed(id)).toBe(10_000);
    expect(await SupplierPayment.countDocuments()).toBe(0);
  });

  it('cannot overpay or double-save under simultaneous requests', async () => {
    const { id } = await addSupplier({ openingBalancePaise: 10_000 });
    const same = { idempotencyKey: key() };
    const repeats = await Promise.all(Array.from({ length: 4 }, () => pay(id, 3_000, same)));
    expect(repeats.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await owed(id)).toBe(7_000);

    const rush = await Promise.all(Array.from({ length: 4 }, () => pay(id, 4_000)));
    expect(rush.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await owed(id)).toBe(3_000);
    await ledger(id);
  });
});

describe('old supplier balance', () => {
  it('can be entered later, once, even for suppliers saved before dues existed', async () => {
    // As an older version of the app stored it: no balance fields at all.
    const { insertedId } = await Supplier.collection.insertOne({
      name: 'Old Supplier', phone: '', address: '', notes: '', active: true, createdAt: new Date(), updatedAt: new Date(),
    });
    const id = String(insertedId);
    expect((await ledger(id)).balancePaise).toBe(0);
    await buy({ paidPaise: 0 }, { supplierId: id }).expect(201);

    const tries = await Promise.all(
      Array.from({ length: 3 }, () => post(`/suppliers/${id}/opening-balance`, { amountPaise: 25_000 })),
    );
    expect(tries.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await owed(id)).toBe(75_000);
    expect((await ledger(id)).entries.at(-1)).toMatchObject({ type: 'opening', balancePaise: 25_000 });
    // Balances cannot be changed through the ordinary edit.
    const patch = await request(app).patch(`/api/suppliers/${id}`).set(auth).send({ balancePaise: 0 });
    expect(patch.status).toBe(400);
  });
});

describe('supplier dues list and report', () => {
  const period = () =>
    `?${new URLSearchParams({ from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString() })}`;

  it('total what is owed, including to deactivated suppliers', async () => {
    const a = await addSupplier({ openingBalancePaise: 10_000 });
    const b = await addSupplier({ name: 'Om Suppliers', openingBalancePaise: 30_000 });
    await addSupplier({ name: 'Paid Up' });
    await request(app).patch(`/api/suppliers/${a.id}`).set(auth).send({ active: false }).expect(200);
    const { body } = await get('/suppliers?due=1').expect(200);
    expect(body.suppliers.map((s: { id: string }) => s.id)).toEqual([b.id, a.id]);
    expect(body).toMatchObject({ totalOwedPaise: 40_000, suppliersOwed: 2 });
    await pay(a.id, 10_000).expect(201); // a deactivated supplier can still be paid
  });

  it('report bought, paid by each method, reduced and owed', async () => {
    const { id } = await addSupplier({ openingBalancePaise: 10_000 });
    await buy({ paidPaise: 20_000, method: 'cash' }, { supplierId: id }).expect(201);
    await buy({ paidPaise: 50_000, method: 'cash' }).expect(201); // no supplier
    await pay(id, 15_000, { method: 'bank' }).expect(201);
    await pay(id, 1_000, { method: 'reduce', note: 'Discount' }).expect(201);
    // A purchase from before payments were recorded: never counted as paid or as owed.
    const { insertedId: oldId } = await Purchase.collection.insertOne({
      purchaseNumber: 'PUR-OLD', idempotencyKey: key(), supplierId: null, supplierName: null, supplierInvoiceNumber: '', note: '',
      items: [], totalPaise: 7_000, createdByName: 'x', createdAt: new Date(),
    });
    expect((await get(`/purchases/${oldId}`)).body.purchase).toMatchObject({ paidPaise: null, duePaise: 0 });

    const { body } = await get(`/reports/suppliers${period()}`).expect(200);
    expect(body.rows[0]).toMatchObject({
      supplierId: id, name: 'Shiv Traders', purchases: 1, boughtPaise: 50_000, paidAtPurchasePaise: 20_000,
      paidLaterPaise: 15_000, correctedPaise: -1_000, owedNowPaise: 24_000,
    });
    expect(body.rows[1]).toMatchObject({ supplierId: null, name: null, purchases: 2, notRecordedPaise: 7_000 });
    expect(body.totals).toMatchObject({
      boughtPaise: 107_000, paidPaise: 85_000, cashPaidPaise: 70_000, upiPaidPaise: 0, bankPaidPaise: 15_000,
      correctedPaise: -1_000, notRecordedPaise: 7_000, owedNowPaise: 24_000, suppliersOwed: 1,
    });
  });
});
