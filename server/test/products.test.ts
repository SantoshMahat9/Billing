import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Product } from '../src/models/Product.js';
import { StockMovement } from '../src/models/StockMovement.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

// A replica set, because creating a product uses a transaction.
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

const agarbatti = {
  name: 'Agarbatti Chandan',
  unit: 'packet',
  purchasePricePaise: 2000,
  sellingPricePaise: 2550,
};

const create = (extra: object = {}, role: Role = 'owner') =>
  request(app)
    .post('/api/products')
    .set(as(role))
    .send({ ...agarbatti, ...extra });

async function created(extra: object = {}) {
  const res = await create(extra);
  expect(res.status).toBe(201);
  return res.body.product;
}

const patch = (id: string, body: object, role: Role = 'owner') =>
  request(app).patch(`/api/products/${id}`).set(as(role)).send(body);

const lookup = (code: string, role: Role = 'billing_staff') =>
  request(app).get('/api/products/lookup').query({ code }).set(as(role));

describe('creating products', () => {
  it('assigns product codes in order', async () => {
    expect((await created()).productCode).toBe('P0001');
    expect((await created()).productCode).toBe('P0002');
  });

  it('never gives two products the same code, even when created at once', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => create()));
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    expect(new Set(results.map((r) => r.body.product.productCode)).size).toBe(8);
  });

  it('records opening stock as a stock movement', async () => {
    const product = await created({ openingStock: 12.5, reorderLevel: 20 });
    expect(product).toMatchObject({ stock: 12.5, reorderLevel: 20, lowStock: true });
    const movements = await StockMovement.find({ productId: product.id });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ movementType: 'opening', quantityDeltaMilli: 12500 });
  });

  it.each([
    { sellingPricePaise: -1 },
    { sellingPricePaise: 10.5 },
    { openingStock: -1 },
    { openingStock: 1.2345 },
    { name: '  ' },
    { unit: 'handful' },
    { barcodes: ['P0009'] },
    { barcodes: ['has space'] },
    { stockMilli: 5000 },
  ])('rejects %j', async (bad) => {
    expect((await create(bad)).status).toBe(400);
    expect(await Product.countDocuments()).toBe(0);
  });

  it('rejects a category that does not exist', async () => {
    const res = await create({ categoryId: '0123456789abcdef01234567' });
    expect(res.body.error.code).toBe('UNKNOWN_CATEGORY');
  });
});

describe('barcodes', () => {
  it('allows many products without a barcode', async () => {
    await created();
    await created();
  });

  it('will not give one barcode to two products, and saves nothing when refused', async () => {
    await created({ barcodes: ['8901234567890'] });
    const res = await create({ barcodes: ['8901234567890'], openingStock: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BARCODE_TAKEN');
    expect(await Product.countDocuments()).toBe(1);
    expect(await StockMovement.countDocuments()).toBe(0);
  });

  it('links a barcode to an existing product', async () => {
    const first = await created();
    const second = await created();
    const map = (productId: string) =>
      request(app)
        .post('/api/products/barcode-map')
        .set(as('manager'))
        .send({ productId, barcode: '8900000000017' });

    expect((await map(first.id)).status).toBe(200);
    expect((await map(first.id)).body.product.barcodes).toEqual(['8900000000017']);
    expect((await map(second.id)).status).toBe(409);
    expect((await lookup('8900000000017')).body.product.id).toBe(first.id);
  });
});

describe('scan lookup', () => {
  it('finds a product by its code or its barcode', async () => {
    const product = await created({ barcodes: ['ABC-123'] });
    for (const code of ['P0001', 'p0001', 'ABC-123', ' ABC-123 ']) {
      const res = await lookup(code);
      expect(res.body.product.id).toBe(product.id);
    }
  });

  it('says clearly when a code is unknown', async () => {
    const res = await lookup('0000000000000');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('UNKNOWN_CODE');
  });
});

describe('editing products', () => {
  it('changes only the fields sent', async () => {
    const product = await created({ barcodes: ['111222'], reorderLevel: 5, mrpPaise: 3000 });
    const res = await patch(product.id, { name: 'Renamed' });
    expect(res.body.product).toMatchObject({
      name: 'Renamed',
      barcodes: ['111222'],
      reorderLevel: 5,
      mrpPaise: 3000,
    });
  });

  it('does not allow stock to be edited directly', async () => {
    const product = await created({ openingStock: 3 });
    expect((await patch(product.id, { stock: 100 })).status).toBe(400);
    expect((await patch(product.id, { openingStock: 100 })).status).toBe(400);
  });

  it('records who changed a price, with old and new values', async () => {
    const product = await created();
    await patch(product.id, { sellingPricePaise: 2700 }).expect(200);
    const log = await AuditLog.findOne({ action: 'product.update' }).lean();
    expect(log?.actorName).toBe('owner');
    expect(log?.details.sellingPricePaise).toEqual({ from: 2550, to: 2700 });
  });

  it('hides deactivated products from the normal list', async () => {
    const product = await created();
    await patch(product.id, { active: false }).expect(200);
    const list = (status?: string) =>
      request(app)
        .get('/api/products')
        .query(status ? { status } : {})
        .set(as('owner'));
    expect((await list()).body.total).toBe(0);
    expect((await list('inactive')).body.total).toBe(1);
  });
});

describe('searching', () => {
  it('matches name, code and barcode, and treats symbols as plain text', async () => {
    await created({ barcodes: ['555666'] });
    await created({ name: 'Camphor (Kapur) 100g' });
    const search = async (term: string) =>
      (await request(app).get('/api/products').query({ search: term }).set(as('owner'))).body.total;
    expect(await search('chandan')).toBe(1);
    expect(await search('p0002')).toBe(1);
    expect(await search('555666')).toBe(1);
    expect(await search('(kapur)')).toBe(1);
    expect(await search('.*')).toBe(0);
  });
});

describe('product permissions', () => {
  it('lets billing staff look up products without seeing the purchase price', async () => {
    await created();
    const res = await lookup('P0001');
    expect(res.body.product.sellingPricePaise).toBe(2550);
    expect(res.body.product).not.toHaveProperty('purchasePricePaise');
  });

  it('stops billing staff from changing anything', async () => {
    const product = await created();
    expect((await create({}, 'billing_staff')).status).toBe(403);
    expect((await patch(product.id, { name: 'x' }, 'billing_staff')).status).toBe(403);
  });

  it('lets a manager edit details but not prices', async () => {
    const product = await created();
    expect((await create({}, 'manager')).status).toBe(403);
    // The form sends every field, so unchanged prices must be accepted.
    const same = await patch(product.id, { name: 'New name', sellingPricePaise: 2550 }, 'manager');
    expect(same.status).toBe(200);
    expect((await patch(product.id, { sellingPricePaise: 1 }, 'manager')).status).toBe(403);
    expect((await patch(product.id, { mrpPaise: 9900 }, 'manager')).status).toBe(403);
  });
});

describe('categories', () => {
  const add = (name: string, role: Role = 'owner') =>
    request(app).post('/api/categories').set(as(role)).send({ name });

  it('creates categories and refuses duplicates regardless of capitals', async () => {
    const res = await add('Agarbatti');
    expect(res.status).toBe(201);
    expect((await add('agarbatti')).body.error.code).toBe('CATEGORY_EXISTS');
    expect((await add('Diya', 'billing_staff')).status).toBe(403);
    const product = await created({ categoryId: res.body.category.id });
    expect(product.categoryId).toBe(res.body.category.id);
  });
});
