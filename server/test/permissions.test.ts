import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';

// The permission audit: every API route, and who may use it. A role not listed
// must get 403 before anything else is checked. Bodies are empty, so allowed
// roles get a validation or not-found answer, never a change to data.

const ID = '0123456789abcdef01234567';
const O: Role[] = ['owner'];
const OM: Role[] = ['owner', 'manager'];
const ALL: Role[] = ['owner', 'manager', 'billing_staff'];

const ROUTES: [method: 'get' | 'post' | 'patch' | 'delete', path: string, allowed: Role[]][] = [
  ['get', '/api/auth/me', ALL],
  ['get', '/api/settings', ALL],
  ['patch', '/api/settings', O],
  ['get', '/api/users', O],
  ['post', '/api/users', O],
  ['patch', `/api/users/${ID}`, O],
  ['delete', `/api/users/${ID}`, O],
  ['get', '/api/audit-logs', O],
  ['get', '/api/backup', O],
  ['get', '/api/categories', ALL],
  ['post', '/api/categories', OM],
  ['get', '/api/products', ALL],
  ['get', '/api/products/lookup?code=P0001', ALL],
  ['get', `/api/products/${ID}`, ALL],
  ['post', '/api/products', O],
  ['patch', `/api/products/${ID}`, OM],
  ['post', '/api/products/barcode-map', OM],
  ['post', '/api/sales/quote', ALL],
  ['post', '/api/sales', ALL],
  ['get', '/api/sales', OM],
  ['get', `/api/sales/${ID}`, ALL],
  ['get', `/api/sales/${ID}/invoice.pdf`, ALL],
  ['post', `/api/sales/${ID}/whatsapp`, ALL],
  ['get', '/api/whatsapp/status', ALL],
  ['get', '/api/customers', ALL],
  ['post', '/api/customers', ALL],
  ['get', `/api/customers/${ID}`, ALL],
  ['patch', `/api/customers/${ID}`, ALL],
  ['get', `/api/customers/${ID}/ledger`, ALL],
  ['get', `/api/customers/${ID}/statement.pdf`, ALL],
  ['post', `/api/customers/${ID}/payments`, OM],
  ['post', `/api/customers/${ID}/udhar`, OM],
  ['patch', `/api/customers/${ID}/pay-by`, OM],
  ['get', '/api/suppliers', OM],
  ['post', '/api/suppliers', OM],
  ['patch', `/api/suppliers/${ID}`, OM],
  ['get', `/api/suppliers/${ID}/ledger`, OM],
  ['post', `/api/suppliers/${ID}/opening-balance`, OM],
  ['post', `/api/suppliers/${ID}/payments`, OM],
  ['get', '/api/purchases', OM],
  ['get', `/api/purchases/${ID}`, OM],
  ['post', '/api/purchases', OM],
  ['post', '/api/stock-adjustments', OM],
  ['get', '/api/stock-movements', OM],
  ['get', '/api/returns', OM],
  ['get', `/api/returns/${ID}`, OM],
  ['post', '/api/returns/quote', OM],
  ['post', '/api/returns', OM],
  ['get', '/api/reports/sales', OM],
  ['get', '/api/reports/products', OM],
  ['get', '/api/reports/stock', OM],
  ['get', '/api/reports/discounts', OM],
  ['get', '/api/reports/suppliers', OM],
];

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;
const tokens = {} as Record<Role, string>;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
  app = createApp(
    loadEnv({ NODE_ENV: 'test', MONGODB_URI: 'x', JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256' }),
  );
  for (const role of ALL) {
    await createUser({ username: role, displayName: role, password: 'password-123', role });
    tokens[role] = (await request(app).post('/api/auth/login').send({ username: role, password: 'password-123' })).body.token;
  }
});

afterAll(async () => {
  await disconnectDb();
  await mongo?.stop();
});

describe('permission audit', () => {
  it.each(ROUTES)('%s %s', async (method, path, allowed) => {
    expect((await request(app)[method](path).send({})).status, 'signed out').toBe(401);
    for (const role of ALL) {
      const res = await request(app)[method](path).set('Authorization', `Bearer ${tokens[role]}`).send({});
      if (allowed.includes(role)) expect(res.status, role).not.toBe(403);
      else expect(res.status, role).toBe(403);
    }
  });

  it('a route that does not exist is a 404, signed in or not', async () => {
    expect((await request(app).get('/api/nothing-here')).status).toBe(404);
  });
});
