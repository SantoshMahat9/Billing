import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Customer } from '../src/models/Customer.js';
import { CustomerPayment } from '../src/models/CustomerPayment.js';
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

async function newCustomer(body: object = {}, role: Role = 'owner') {
  const res = await request(app)
    .post('/api/customers')
    .set(as(role))
    .send({ name: 'Sharma Ji', phone: '98765 43210', ...body });
  expect(res.status).toBe(201);
  return res.body.customer;
}

async function newProduct(price: number, stock = 100) {
  const res = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({ name: 'Item', unit: 'piece', purchasePricePaise: 1, sellingPricePaise: price, openingStock: stock });
  return res.body.product.id as string;
}

const sell = (body: object, role: Role = 'billing_staff') =>
  request(app)
    .post('/api/sales')
    .set(as(role))
    .send({ idempotencyKey: randomUUID(), ...body });

const pay = (customerId: string, body: object, role: Role = 'manager') =>
  request(app)
    .post(`/api/customers/${customerId}/payments`)
    .set(as(role))
    .send({ method: 'cash', idempotencyKey: randomUUID(), ...body });

const balanceOf = async (id: string) => (await Customer.findById(id))!.balancePaise;

describe('customer records', () => {
  it('lets billing staff add a customer, storing the phone without spaces', async () => {
    const c = await newCustomer({}, 'billing_staff');
    expect(c).toMatchObject({ name: 'Sharma Ji', phone: '9876543210', balancePaise: 0 });
  });

  it('only lets people who handle Udhar set an old balance', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set(as('billing_staff'))
      .send({ name: 'X', openingBalancePaise: 50_000 });
    expect(res.status).toBe(403);
    const c = await newCustomer({ openingBalancePaise: 50_000 });
    expect(c.balancePaise).toBe(50_000);
  });

  it('does not allow the old balance to be changed later', async () => {
    const c = await newCustomer({ openingBalancePaise: 50_000 });
    const res = await request(app)
      .patch(`/api/customers/${c.id}`)
      .set(as('owner'))
      .send({ openingBalancePaise: 0 });
    expect(res.status).toBe(400);
  });

  it.each([{ phone: '12ab' }, { phone: '123' }, { name: '' }, { whatsappNumber: 'call me' }])(
    'rejects %j',
    async (bad) => {
      const res = await request(app).post('/api/customers').set(as('owner')).send({ name: 'A', ...bad });
      expect(res.status).toBe(400);
    },
  );

  it('searches by name or phone and lists customers who owe money', async () => {
    const sharma = await newCustomer();
    await newCustomer({ name: 'Gupta Store', phone: '9123456789' });
    const list = async (query: object) =>
      (await request(app).get('/api/customers').query(query).set(as('billing_staff'))).body;
    expect((await list({ search: 'sharma' })).total).toBe(1);
    expect((await list({ search: '91234' })).total).toBe(1);
    expect((await list({ search: '98765 432' })).customers[0].id).toBe(sharma.id);

    const id = await newProduct(10_000);
    await sell({
      customerId: sharma.id,
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 10_000,
      payment: { method: 'credit' },
    }).expect(201);
    const due = await list({ due: '1' });
    expect(due.total).toBe(1);
    expect(due.totalDuePaise).toBe(10_000);
  });

  it('records who confirmed WhatsApp consent', async () => {
    const c = await newCustomer();
    expect(c.whatsappOptIn).toBe(false);
    const res = await request(app)
      .patch(`/api/customers/${c.id}`)
      .set(as('billing_staff'))
      .send({ whatsappOptIn: true, whatsappNumber: '9876543210' });
    expect(res.body.customer.whatsappOptIn).toBe(true);
    expect(res.body.customer.whatsappOptInAt).toBeTruthy();
    const log = await AuditLog.findOne({ action: 'customer.update' }).lean();
    expect(log).toMatchObject({ actorName: 'billing_staff', details: { whatsappOptIn: true } });
  });
});

describe('credit (Udhar) sales', () => {
  it('needs a customer', async () => {
    const id = await newProduct(1000);
    const res = await sell({
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 1000,
      payment: { method: 'credit' },
    });
    expect(res.body.error.code).toBe('CUSTOMER_REQUIRED');
  });

  it('adds the bill to what the customer owes', async () => {
    const c = await newCustomer({ openingBalancePaise: 500 });
    const id = await newProduct(1000);
    const res = await sell({
      customerId: c.id,
      items: [{ productId: id, quantity: 3 }],
      expectedGrandTotalPaise: 3000,
      payment: { method: 'credit' },
    });
    expect(res.status).toBe(201);
    expect(res.body.sale).toMatchObject({
      customerName: 'Sharma Ji',
      paymentMethod: 'credit',
      paidAmountPaise: 0,
      dueAmountPaise: 3000,
      payments: [],
    });
    expect(res.body.customerBalancePaise).toBe(3500);
  });

  it('does not change the balance for cash bills, but keeps them in the history', async () => {
    const c = await newCustomer();
    const id = await newProduct(1000);
    await sell({
      customerId: c.id,
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 1000,
      payment: { method: 'cash' },
    }).expect(201);
    expect(await balanceOf(c.id)).toBe(0);
    const ledger = await request(app).get(`/api/customers/${c.id}/ledger`).set(as('billing_staff'));
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.entries[0]).toMatchObject({ type: 'sale', method: 'cash', debitPaise: 0, billTotalPaise: 1000 });
  });

  it('leaves the balance alone when the sale fails', async () => {
    const c = await newCustomer();
    const id = await newProduct(1000, 1);
    const res = await sell({
      customerId: c.id,
      items: [{ productId: id, quantity: 2 }],
      expectedGrandTotalPaise: 2000,
      payment: { method: 'credit' },
    });
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await balanceOf(c.id)).toBe(0);
  });

  it('refuses deactivated customers', async () => {
    const c = await newCustomer();
    await request(app).patch(`/api/customers/${c.id}`).set(as('owner')).send({ active: false });
    const id = await newProduct(1000);
    const res = await sell({
      customerId: c.id,
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 1000,
      payment: { method: 'credit' },
    });
    expect(res.body.error.code).toBe('CUSTOMER_INACTIVE');
  });

  it('keeps the customer name on old bills after a rename', async () => {
    const c = await newCustomer();
    const id = await newProduct(1000);
    const sale = await sell({
      customerId: c.id,
      items: [{ productId: id, quantity: 1 }],
      expectedGrandTotalPaise: 1000,
      payment: { method: 'credit' },
    });
    await request(app).patch(`/api/customers/${c.id}`).set(as('owner')).send({ name: 'New Name' });
    const bill = await request(app).get(`/api/sales/${sale.body.sale.id}`).set(as('owner'));
    expect(bill.body.sale.customerName).toBe('Sharma Ji');
  });
});

describe('collecting Udhar payments', () => {
  async function customerOwing(amount: number) {
    const c = await newCustomer({ openingBalancePaise: amount });
    return c.id as string;
  }

  it('reduces the balance and issues a receipt number', async () => {
    const id = await customerOwing(10_000);
    const res = await pay(id, { amountPaise: 4000, method: 'upi', reference: 'UTR123' });
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ receiptNumber: 'RCPT-000001', amountPaise: 4000, method: 'upi' });
    expect(res.body.customer.balancePaise).toBe(6000);
  });

  it('refuses more than is due', async () => {
    const id = await customerOwing(1000);
    const res = await pay(id, { amountPaise: 1001 });
    expect(res.body.error.code).toBe('OVERPAYMENT');
    expect(await balanceOf(id)).toBe(1000);
  });

  it('is not open to billing staff', async () => {
    const id = await customerOwing(1000);
    expect((await pay(id, { amountPaise: 100 }, 'billing_staff')).status).toBe(403);
  });

  it('records one payment when the button is pressed twice', async () => {
    const id = await customerOwing(1000);
    const body = { amountPaise: 1000, idempotencyKey: randomUUID() };
    const results = await Promise.all([pay(id, body), pay(id, body), pay(id, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await CustomerPayment.countDocuments()).toBe(1);
    expect(await balanceOf(id)).toBe(0);
  });

  it('cannot take the balance below zero when two payments arrive together', async () => {
    const id = await customerOwing(1000);
    const results = await Promise.all([pay(id, { amountPaise: 700 }), pay(id, { amountPaise: 700 })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await balanceOf(id)).toBe(300);
  });
});

describe('customer ledger', () => {
  it('explains the balance entry by entry', async () => {
    const c = await newCustomer({ openingBalancePaise: 500 });
    const product = await newProduct(1000);
    const credit = (quantity: number, total: number) =>
      sell({
        customerId: c.id,
        items: [{ productId: product, quantity }],
        expectedGrandTotalPaise: total,
        payment: { method: 'credit' },
      }).expect(201);

    await credit(1, 1000);
    await pay(c.id, { amountPaise: 300 }).expect(201);
    await credit(2, 2000);
    await sell({
      customerId: c.id,
      items: [{ productId: product, quantity: 1 }],
      expectedGrandTotalPaise: 1000,
      payment: { method: 'upi' },
    }).expect(201);

    const res = await request(app).get(`/api/customers/${c.id}/ledger`).set(as('manager'));
    const rows = [...res.body.entries].reverse().map((e: Record<string, unknown>) => [
      e.type,
      e.debitPaise,
      e.creditPaise,
      e.balancePaise,
    ]);
    expect(rows).toEqual([
      ['opening', 500, 0, 500],
      ['sale', 1000, 0, 1500],
      ['payment', 0, 300, 1200],
      ['sale', 2000, 0, 3200],
      ['sale', 0, 0, 3200],
    ]);
    expect(res.body.balancePaise).toBe(3200);
    expect(res.body.calculatedBalancePaise).toBe(3200);
  });
});
