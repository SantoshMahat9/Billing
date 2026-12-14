import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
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
    await createUser({ username: role, displayName: `The ${role}`, password: 'password-123', role });
    const res = await request(app).post('/api/auth/login').send({ username: role, password: 'password-123' });
    return res.body.token as string;
  };
  tokens = { owner: await signIn('owner'), manager: await signIn('manager'), billing_staff: await signIn('billing_staff') };
});

const as = (role: Role) => ({ Authorization: `Bearer ${tokens[role]}` });
const key = () => randomUUID();

async function product(fields: { name?: string; unit?: string; cost?: number; price?: number; stock?: number; reorder?: number } = {}) {
  const res = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({
      name: fields.name ?? 'Diya',
      unit: fields.unit ?? 'piece',
      purchasePricePaise: fields.cost ?? 600,
      sellingPricePaise: fields.price ?? 1000,
      openingStock: fields.stock ?? 10,
      reorderLevel: fields.reorder ?? 0,
    });
  expect(res.status).toBe(201);
  return res.body.product.id as string;
}
const stockOf = async (id: string) => (await Product.findById(id))!.stockMilli / 1000;

async function sell(
  items: { productId: string; quantity: number }[],
  total: number,
  extra: { discountPercent?: number; customerId?: string; payment?: object } = {},
) {
  const res = await request(app)
    .post('/api/sales')
    .set(as('owner'))
    .send({
      idempotencyKey: key(),
      items,
      expectedGrandTotalPaise: total,
      payment: { method: 'cash' },
      ...extra,
    });
  expect(res.status).toBe(201);
  return res.body.sale;
}

const adjust = (body: object, role: Role = 'manager') =>
  request(app).post('/api/stock-adjustments').set(as(role)).send({ idempotencyKey: key(), ...body });

const giveBack = (body: object, role: Role = 'manager') =>
  request(app)
    .post('/api/returns')
    .set(as(role))
    .send({ idempotencyKey: key(), reason: 'Customer changed mind', refundMethod: 'cash', ...body });

/** Every product's stock must be explained by its movement records. */
async function expectStockMatchesMovements() {
  for (const p of await Product.find()) {
    const [sum] = await StockMovement.aggregate([
      { $match: { productId: p._id } },
      { $group: { _id: null, total: { $sum: '$quantityDeltaMilli' } } },
    ]);
    expect(sum?.total ?? 0, p.name).toBe(p.stockMilli);
  }
}

describe('suppliers', () => {
  it('are kept by owner and manager, one per name', async () => {
    const res = await request(app).post('/api/suppliers').set(as('manager')).send({ name: 'Shiv Traders', phone: '98100 11111' });
    expect(res.status).toBe(201);
    expect(res.body.supplier.phone).toBe('9810011111');
    expect((await request(app).post('/api/suppliers').set(as('owner')).send({ name: 'shiv traders' })).body.error.code).toBe(
      'SUPPLIER_EXISTS',
    );
    expect((await request(app).get('/api/suppliers').set(as('billing_staff'))).status).toBe(403);
    const found = await request(app).get('/api/suppliers').query({ search: '11111' }).set(as('owner'));
    expect(found.body.suppliers.map((s: { name: string }) => s.name)).toEqual(['Shiv Traders']);
  });
});

describe('purchases', () => {
  it('add stock, record movements and update the purchase price, once per key', async () => {
    const diya = await product({ cost: 600, stock: 10 });
    const ghee = await product({ name: 'Ghee', unit: 'kg', cost: 50_000, stock: 0 });
    const supplier = (await request(app).post('/api/suppliers').set(as('owner')).send({ name: 'Shiv Traders' })).body.supplier;
    const body = {
      idempotencyKey: key(),
      supplierId: supplier.id,
      supplierInvoiceNumber: 'ST/2026/118',
      items: [
        { productId: diya, quantity: 100, unitCostPaise: 550 },
        { productId: ghee, quantity: 2.5, unitCostPaise: 48_000 },
      ],
      payment: { paidPaise: 175_000, method: 'cash' },
    };
    const res = await request(app).post('/api/purchases').set(as('manager')).send(body);
    expect(res.status).toBe(201);
    expect(res.body.purchase).toMatchObject({ purchaseNumber: 'PUR-000001', supplierName: 'Shiv Traders', totalPaise: 175_000 });
    expect(await stockOf(diya)).toBe(110);
    expect(await stockOf(ghee)).toBe(2.5);
    expect((await Product.findById(diya))!.purchasePricePaise).toBe(550);
    expect((await Product.findById(diya))!.sellingPricePaise).toBe(1000);

    const again = await request(app).post('/api/purchases').set(as('manager')).send(body);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(await stockOf(diya)).toBe(110);

    const history = await request(app).get('/api/purchases').query({ search: '118' }).set(as('owner'));
    expect(history.body.total).toBe(1);
    await expectStockMatchesMovements();
  });

  it('refuses half pieces, unknown suppliers and billing staff', async () => {
    const diya = await product();
    const send = (body: object, role: Role = 'owner') =>
      request(app)
        .post('/api/purchases')
        .set(as(role))
        .send({
          idempotencyKey: key(),
          items: [{ productId: diya, quantity: 1, unitCostPaise: 500 }],
          payment: { paidPaise: 500, method: 'cash' },
          ...body,
        });
    expect((await send({ items: [{ productId: diya, quantity: 1.5, unitCostPaise: 500 }] })).body.error.code).toBe('WHOLE_QUANTITY');
    expect((await send({ supplierId: '0123456789abcdef01234567' })).body.error.code).toBe('UNKNOWN_SUPPLIER');
    expect((await send({}, 'billing_staff')).status).toBe(403);
    expect((await send({})).status).toBe(201); // no supplier: bought for cash at the market
    expect(await stockOf(diya)).toBe(11);
  });
});

describe('stock adjustments', () => {
  it('remove damaged goods but never below zero', async () => {
    const diya = await product({ stock: 10 });
    const damaged = await adjust({ productId: diya, reason: 'damage', quantity: 3, note: 'Broken in transit' });
    expect(damaged.status).toBe(201);
    expect(damaged.body.stock).toBe(7);
    expect((await adjust({ productId: diya, reason: 'expiry', quantity: 8 })).body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await adjust({ productId: diya, reason: 'damage', change: 'add', quantity: 1 })).status).toBe(400);
    expect(await stockOf(diya)).toBe(7);
  });

  it('need a reason written for corrections, and are owner/manager only', async () => {
    const diya = await product({ stock: 10 });
    expect((await adjust({ productId: diya, reason: 'correction', change: 'add', quantity: 2 })).status).toBe(400);
    expect((await adjust({ productId: diya, reason: 'correction', change: 'add', quantity: 2, note: 'Miscounted carton' })).status).toBe(201);
    expect((await adjust({ productId: diya, reason: 'damage', quantity: 1 }, 'billing_staff')).status).toBe(403);
    expect(await stockOf(diya)).toBe(12);
  });

  it('set the stock to what was counted, and are saved once per key', async () => {
    const ghee = await product({ unit: 'kg', stock: 5 });
    const body = { idempotencyKey: key(), productId: ghee, reason: 'stock_count', countedQuantity: 4.25 };
    const first = await request(app).post('/api/stock-adjustments').set(as('owner')).send(body);
    expect(first.body).toMatchObject({ stock: 4.25, movement: { quantity: -0.75 } });
    const again = await request(app).post('/api/stock-adjustments').set(as('owner')).send(body);
    expect(again.body.replayed).toBe(true);
    expect(await stockOf(ghee)).toBe(4.25);
    // A count that matches is still recorded, as proof the shelf was checked.
    expect((await adjust({ productId: ghee, reason: 'stock_count', countedQuantity: 4.25 })).body.movement.quantity).toBe(0);
  });

  it('show in the product history with the stock after each change', async () => {
    const diya = await product({ stock: 10 });
    await sell([{ productId: diya, quantity: 2 }], 2000);
    await adjust({ productId: diya, reason: 'internal_use', quantity: 1, note: 'Shop puja' });
    const res = await request(app).get('/api/stock-movements').query({ productId: diya }).set(as('manager'));
    expect(res.body.movements.map((m: { type: string; quantity: number; balanceAfter: number }) => [m.type, m.quantity, m.balanceAfter])).toEqual([
      ['internal_use', -1, 7],
      ['sale', -2, 8],
      ['opening', 10, 10],
    ]);
    expect(res.body.movements[1].referenceNumber).toBe('INV-000001');
    expect(res.body.movements[0]).toMatchObject({ createdByName: 'The manager', note: 'Shop puja' });
    expect(res.body.stockCheck).toEqual({ stock: 7, fromMovements: 7 });
    expect((await request(app).get('/api/stock-movements').set(as('billing_staff'))).status).toBe(403);
  });
});

describe('returns', () => {
  it('refund what was paid after the bill discount, and restock only what is put back', async () => {
    const diya = await product({ price: 1000, stock: 10 });
    const lamp = await product({ name: 'Lamp', price: 333, stock: 10 });
    // 5 × ₹10 + 3 × ₹3.33 = ₹59.99, less 10% = ₹53.99
    const sale = await sell(
      [
        { productId: diya, quantity: 5 },
        { productId: lamp, quantity: 3 },
      ],
      5399,
      { discountPercent: 10 },
    );
    const quote = await request(app)
      .post('/api/returns/quote')
      .set(as('manager'))
      .send({ saleId: sale.id, items: [{ productId: diya, quantity: 2, restock: true }] });
    expect(quote.body.quote.refundPaise).toBe(1800);

    const first = await giveBack({
      saleId: sale.id,
      items: [
        { productId: diya, quantity: 2, restock: true },
        { productId: lamp, quantity: 1, restock: false },
      ],
    });
    expect(first.status).toBe(201);
    expect(first.body.return).toMatchObject({ returnNumber: 'RET-000001', refundPaise: 1800 + 300, billNumber: sale.billNumber });
    expect(await stockOf(diya)).toBe(7); // 10 − 5 sold + 2 back
    expect(await stockOf(lamp)).toBe(7); // the broken lamp is not put back

    expect((await giveBack({ saleId: sale.id, items: [{ productId: diya, quantity: 4, restock: true }] })).body.error.code).toBe(
      'RETURN_TOO_MUCH',
    );

    // Everything else comes back: the refunds add up to exactly what was paid.
    const rest = await giveBack({
      saleId: sale.id,
      items: [
        { productId: diya, quantity: 3, restock: true },
        { productId: lamp, quantity: 2, restock: true },
      ],
    });
    expect(first.body.return.refundPaise + rest.body.return.refundPaise).toBe(5399);
    expect((await Sale.findById(sale.id))!.refundedPaise).toBe(5399);

    const bill = await request(app).get(`/api/sales/${sale.id}`).set(as('manager'));
    expect(bill.body.returns.map((r: { returnNumber: string }) => r.returnNumber)).toEqual(['RET-000001', 'RET-000002']);
    expect(bill.body.returnable.every((r: { returnableQuantity: number }) => r.returnableQuantity === 0)).toBe(true);
    await expectStockMatchesMovements();
  });

  it('can take the refund off Udhar, but not more than is owed', async () => {
    const diya = await product({ price: 1000, stock: 10 });
    const customer = (await request(app).post('/api/customers').set(as('owner')).send({ name: 'Verma' })).body.customer;
    const sale = await sell([{ productId: diya, quantity: 4 }], 4000, { customerId: customer.id, payment: { method: 'credit' } });
    await request(app)
      .post(`/api/customers/${customer.id}/payments`)
      .set(as('owner'))
      .send({ idempotencyKey: key(), amountPaise: 3500, method: 'cash' })
      .expect(201);

    const tooMuch = await giveBack({ saleId: sale.id, items: [{ productId: diya, quantity: 1, restock: true }], refundMethod: 'udhar' });
    expect(tooMuch.body.error.code).toBe('REFUND_MORE_THAN_DUE');
    expect(await stockOf(diya)).toBe(6);

    await request(app)
      .post('/api/sales')
      .set(as('owner'))
      .send({ idempotencyKey: key(), customerId: customer.id, items: [{ productId: diya, quantity: 1 }], expectedGrandTotalPaise: 1000, payment: { method: 'credit' } })
      .expect(201);
    const ok = await giveBack({ saleId: sale.id, items: [{ productId: diya, quantity: 1, restock: true }], refundMethod: 'udhar' });
    expect(ok.status).toBe(201);

    const ledger = (await request(app).get(`/api/customers/${customer.id}/ledger`).set(as('owner'))).body;
    expect(ledger.balancePaise).toBe(500);
    expect(ledger.calculatedBalancePaise).toBe(500);
    expect(ledger.entries[0]).toMatchObject({ type: 'return', reference: 'RET-000001', creditPaise: 1000, id: sale.id });
  });

  it('are owner/manager only, and a walk-in bill has no Udhar to reduce', async () => {
    const diya = await product();
    const sale = await sell([{ productId: diya, quantity: 1 }], 1000);
    const items = [{ productId: diya, quantity: 1, restock: true }];
    expect((await giveBack({ saleId: sale.id, items }, 'billing_staff')).status).toBe(403);
    expect((await giveBack({ saleId: sale.id, items, refundMethod: 'udhar' })).body.error.code).toBe('CUSTOMER_REQUIRED');
    expect((await giveBack({ saleId: sale.id, items, reason: '' })).status).toBe(400);
  });

  it('two returns of the last item at the same moment: only one succeeds', async () => {
    const diya = await product({ stock: 5 });
    const sale = await sell([{ productId: diya, quantity: 1 }], 1000);
    const items = [{ productId: diya, quantity: 1, restock: true }];
    const results = await Promise.all([giveBack({ saleId: sale.id, items }), giveBack({ saleId: sale.id, items })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await stockOf(diya)).toBe(5);
    await expectStockMatchesMovements();
  });
});

describe('reports', () => {
  const day = (iso: string) => new Date(iso);

  it('add up sales, returns, Udhar collected and estimated profit per shop day', async () => {
    const diya = await product({ cost: 600, price: 1000, stock: 100 });
    const customer = (await request(app).post('/api/customers').set(as('owner')).send({ name: 'Verma' })).body.customer;
    const a = await sell([{ productId: diya, quantity: 10 }], 9000, { discountPercent: 10 });
    const b = await sell([{ productId: diya, quantity: 5 }], 5000, { payment: { method: 'upi' } });
    const c = await sell([{ productId: diya, quantity: 2 }], 2000, { customerId: customer.id, payment: { method: 'credit' } });
    // 10 Mar, 11:30 pm in India is still 10 Dec there, though it is 18:00 UTC.
    await Sale.collection.updateOne({ _id: new mongoose.Types.ObjectId(a.id) }, { $set: { createdAt: day('2025-03-10T18:00:00Z') } });
    await Sale.collection.updateOne({ _id: new mongoose.Types.ObjectId(b.id) }, { $set: { createdAt: day('2025-03-10T05:00:00Z') } });
    // 11 Mar, 00:30 in India.
    await Sale.collection.updateOne({ _id: new mongoose.Types.ObjectId(c.id) }, { $set: { createdAt: day('2025-03-10T19:00:00Z') } });

    const period = { from: '2025-03-09T18:30:00Z', to: '2025-03-11T18:30:00Z' }; // 10–11 Mar, India
    let report = (await request(app).get('/api/reports/sales').query(period).set(as('manager'))).body;
    expect(report.rows.map((r: { period: string; bills: number }) => [r.period, r.bills])).toEqual([
      ['2025-03-10', 2],
      ['2025-03-11', 1],
    ]);
    expect(report.rows[0]).toMatchObject({
      subtotalPaise: 15_000,
      discountPaise: 1000,
      salesPaise: 14_000,
      cashSalesPaise: 9000,
      upiSalesPaise: 5000,
      costPaise: 9000,
      profitPaise: 5000,
    });
    expect(report.totals).toMatchObject({ bills: 3, salesPaise: 16_000, udharSalesPaise: 2000 });
    expect(report.linesWithoutCost).toBe(0);

    // A return and an Udhar payment today fall outside the period...
    await giveBack({ saleId: a.id, items: [{ productId: diya, quantity: 1, restock: true }] });
    await request(app)
      .post(`/api/customers/${customer.id}/payments`)
      .set(as('owner'))
      .send({ idempotencyKey: key(), amountPaise: 2000, method: 'upi' })
      .expect(201);
    const today = { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString() };
    report = (await request(app).get('/api/reports/sales').query(today).set(as('owner'))).body;
    // ...and show on the day they happened.
    expect(report.totals).toMatchObject({
      bills: 0,
      returns: 1,
      refundsPaise: 900,
      cashRefundsPaise: 900,
      upiCollectedPaise: 2000,
      cashInPaise: -900,
      upiInPaise: 2000,
      restockedCostPaise: 600,
      profitPaise: -300,
    });

    const monthly = (await request(app).get('/api/reports/sales').query({ ...period, groupBy: 'month' }).set(as('owner'))).body;
    expect(monthly.rows.map((r: { period: string }) => r.period)).toEqual(['2025-03']);
  });

  it('list product sales, stock value, low stock and discounts', async () => {
    const diya = await product({ name: 'Diya', cost: 600, price: 1000, stock: 20, reorder: 15 });
    await product({ name: 'Bell', cost: 10_000, price: 15_000, stock: 2 });
    await sell([{ productId: diya, quantity: 10 }], 9000, { discountPercent: 10 });
    const now = { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString() };

    const products = (await request(app).get('/api/reports/products').query(now).set(as('owner'))).body;
    expect(products.rows).toEqual([
      expect.objectContaining({ name: 'Diya', quantity: 10, salesPaise: 9000, costPaise: 6000, profitPaise: 3000 }),
    ]);
    expect(products.unsold.map((p: { name: string }) => p.name)).toEqual(['Bell']);

    const stock = (await request(app).get('/api/reports/stock').set(as('manager'))).body;
    expect(stock.totals).toEqual({ products: 2, lowStock: 1, valueAtCostPaise: 10 * 600 + 2 * 10_000, valueAtPricePaise: 10 * 1000 + 2 * 15_000 });
    const low = (await request(app).get('/api/reports/stock').query({ low: '1' }).set(as('manager'))).body;
    expect(low.rows.map((r: { name: string }) => r.name)).toEqual(['Diya']);

    const discounts = (await request(app).get('/api/reports/discounts').query(now).set(as('owner'))).body;
    expect(discounts.totals).toEqual({ bills: 1, discountPaise: 1000 });
    expect(discounts.byStaff).toEqual([{ name: 'The owner', bills: 1, discountPaise: 1000 }]);
  });

  it('are for owner and manager only, over a sensible period', async () => {
    const now = { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date().toISOString() };
    expect((await request(app).get('/api/reports/sales').query(now).set(as('billing_staff'))).status).toBe(403);
    expect((await request(app).get('/api/reports/sales').query({ from: now.to, to: now.from }).set(as('owner'))).status).toBe(400);
    expect((await request(app).get('/api/reports/sales').set(as('owner'))).status).toBe(400);
  });
});
