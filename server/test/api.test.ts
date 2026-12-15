import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { User } from '../src/models/User.js';
import { createUser } from '../src/services/users.js';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

const env = loadEnv({
  NODE_ENV: 'test',
  MONGODB_URI: 'set-below',
  JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256',
});

const PASSWORD = 'correct-horse-1';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
});

afterAll(async () => {
  await disconnectDb();
  await mongo?.stop();
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await User.syncIndexes();
  app = createApp(env); // fresh app = fresh rate limiter
  await createUser({ username: 'owner', displayName: 'Owner', password: PASSWORD, role: 'owner' });
  await createUser({
    username: 'cashier',
    displayName: 'Cashier',
    password: PASSWORD,
    role: 'billing_staff',
  });
});

async function login(username: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return { token: res.body.token as string, body: res.body };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const me = (token: string) => request(app).get('/api/auth/me').set(bearer(token));

describe('health', () => {
  it('reports the database as up', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('up');
  });

  it('returns a consistent error for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('sign in', () => {
  it('returns a token, the user and permissions, never the password hash', async () => {
    const { body } = await login('OWNER');
    expect(body.user.role).toBe('owner');
    expect(body.permissions).toContain('users:manage');
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'nope-nope-nope' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ username: 'ghost', password: 'nope-nope-nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('rejects bad input and malformed JSON', async () => {
    const injection = await request(app)
      .post('/api/auth/login')
      .send({ username: { $ne: null }, password: PASSWORD });
    expect(injection.status).toBe(400);

    const broken = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{nope');
    expect(broken.status).toBe(400);
  });

  it('blocks repeated failed attempts', async () => {
    const attempt = () =>
      request(app).post('/api/auth/login').send({ username: 'owner', password: 'wrong-password' });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('rejects missing and tampered tokens', async () => {
    const { token } = await login('owner');
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await me(`${token.slice(0, -4)}AAAA`)).status).toBe(401);
  });

  it('signs out one device without affecting the other', async () => {
    const computer = await login('owner');
    const phone = await login('owner');
    const res = await request(app).post('/api/auth/logout').set(bearer(computer.token));
    expect(res.status).toBe(204);
    expect((await me(computer.token)).status).toBe(401);
    expect((await me(phone.token)).status).toBe(200);
  });
});

describe('permissions', () => {
  it('stops billing staff from managing users, settings and audit history', async () => {
    const { token } = await login('cashier');
    const attempts = [
      request(app).get('/api/users'),
      request(app).post('/api/users').send({}),
      request(app).patch('/api/settings').send({ shopName: 'Mine now' }),
      request(app).get('/api/audit-logs'),
    ];
    for (const attempt of attempts) expect((await attempt.set(bearer(token))).status).toBe(403);
  });

  it('lets any signed-in user read settings', async () => {
    const { token } = await login('cashier');
    const res = await request(app).get('/api/settings').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.settings.maxDiscountPercent).toBe(100);
  });

  it('only gives billing staff discount permission when the owner allows it', async () => {
    const owner = await login('owner');
    const cashier = await login('cashier');
    expect(cashier.body.permissions).not.toContain('discount:apply');

    await request(app)
      .patch('/api/settings')
      .set(bearer(owner.token))
      .send({ billingStaffCanDiscount: true })
      .expect(200);

    expect((await me(cashier.token)).body.permissions).toContain('discount:apply');
  });
});

describe('staff accounts', () => {
  const newManager = {
    username: 'manager1',
    displayName: 'Manager',
    password: PASSWORD,
    role: 'manager',
  };

  it('lets the owner create an account that can sign in', async () => {
    const { token } = await login('owner');
    const res = await request(app).post('/api/users').set(bearer(token)).send(newManager);
    expect(res.status).toBe(201);
    expect((await login('manager1')).body.user.role).toBe('manager');
  });

  it('rejects duplicate usernames and weak passwords', async () => {
    const { token } = await login('owner');
    const duplicate = await request(app)
      .post('/api/users')
      .set(bearer(token))
      .send({ ...newManager, username: 'Cashier' });
    expect(duplicate.status).toBe(409);

    const weak = await request(app)
      .post('/api/users')
      .set(bearer(token))
      .send({ ...newManager, password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details[0].field).toBe('password');
  });

  it('signs a deactivated user out immediately', async () => {
    const owner = await login('owner');
    const cashier = await login('cashier');
    await request(app)
      .patch(`/api/users/${cashier.body.user.id}`)
      .set(bearer(owner.token))
      .send({ active: false })
      .expect(200);

    expect((await me(cashier.token)).status).toBe(401);
    const retry = await request(app)
      .post('/api/auth/login')
      .send({ username: 'cashier', password: PASSWORD });
    expect(retry.status).toBe(401);
  });

  it('signs a user out after a password reset', async () => {
    const owner = await login('owner');
    const cashier = await login('cashier');
    await request(app)
      .patch(`/api/users/${cashier.body.user.id}`)
      .set(bearer(owner.token))
      .send({ password: 'a-new-password' })
      .expect(200);

    expect((await me(cashier.token)).status).toBe(401);
    await login('cashier', 'a-new-password');
  });

  it('does not let the owner lock themselves out', async () => {
    const { token, body } = await login('owner');
    for (const change of [{ active: false }, { role: 'manager' }]) {
      const res = await request(app)
        .patch(`/api/users/${body.user.id}`)
        .set(bearer(token))
        .send(change);
      expect(res.body.error.code).toBe('CANNOT_CHANGE_OWN_ACCESS');
    }
  });
});

describe('signing up', () => {
  const NEW = { username: 'Ramesh.K', displayName: 'Ramesh Kumar', password: 'ramesh-pass-1' };
  const signup = (body: object = NEW) => request(app).post('/api/auth/signup').send(body);
  const tryLogin = (password = NEW.password) =>
    request(app).post('/api/auth/login').send({ username: 'ramesh.k', password });
  const waiting = async (token: string) =>
    (await request(app).get('/api/users').set(bearer(token))).body.users.find((u: any) => u.username === 'ramesh.k');

  it('waits for the owner, who chooses the role', async () => {
    const res = await signup();
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ pending: true });

    const early = await tryLogin();
    expect([early.status, early.body.error.code]).toEqual([403, 'ACCOUNT_PENDING']);
    expect(early.body.token).toBeUndefined();
    // Someone without the password learns nothing about the account.
    expect((await tryLogin('wrong-password')).body.error.code).toBe('INVALID_CREDENTIALS');

    const { token } = await login('owner');
    const user = await waiting(token);
    expect(user).toMatchObject({ pending: true, active: false, role: 'billing_staff' });
    const approve = await request(app).patch(`/api/users/${user.id}`).set(bearer(token)).send({ role: 'manager', active: true });
    expect(approve.body.user).toMatchObject({ pending: false, active: true, role: 'manager' });
    const signedIn = await tryLogin();
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.role).toBe('manager');

    // A deactivated account is not "waiting" again, and an approved one can't be deleted.
    expect((await request(app).delete(`/api/users/${user.id}`).set(bearer(token))).status).toBe(404);
    await request(app).patch(`/api/users/${user.id}`).set(bearer(token)).send({ active: false });
    expect((await tryLogin()).body.error.code).toBe('INVALID_CREDENTIALS');

    const log = await AuditLog.find({ entityId: user.id }).sort({ createdAt: 1 }).lean();
    expect(log.map((l) => l.action)).toEqual(['user.signup', 'user.update', 'user.update']);
    expect(JSON.stringify(log)).not.toContain(NEW.password);
  });

  it('cannot choose its own role or approve itself', async () => {
    for (const extra of [{ role: 'owner' }, { active: true }, { pending: false }]) {
      expect((await signup({ ...NEW, ...extra })).status).toBe(400);
    }
    expect(await User.countDocuments()).toBe(2);
  });

  it('refuses a used username, a space in it and a weak password', async () => {
    expect((await signup({ ...NEW, username: 'OWNER' })).body.error.code).toBe('USERNAME_TAKEN');
    expect((await signup({ ...NEW, username: 'ramesh kumar' })).status).toBe(400);
    expect((await signup({ ...NEW, password: 'short' })).status).toBe(400);
  });

  it('can be rejected, which frees the username', async () => {
    await signup();
    const { token } = await login('owner');
    const user = await waiting(token);
    expect((await request(app).delete(`/api/users/${user.id}`).set(bearer(token))).status).toBe(204);
    expect((await tryLogin()).status).toBe(401);
    expect((await signup()).status).toBe(201);
  });

  it('is limited, and needs an owner to exist', async () => {
    await User.insertMany(
      Array.from({ length: 20 }, (_, i) => ({ username: `w${i}`, displayName: 'W', passwordHash: 'x', role: 'billing_staff', active: false, pending: true })),
    );
    expect((await signup()).body.error.code).toBe('SIGNUPS_FULL');
    await User.deleteMany({});
    expect((await signup()).body.error.code).toBe('NO_OWNER');
    for (let i = 0; i < 8; i++) await signup();
    const blocked = await signup();
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'TOO_MANY_SIGNUPS']);
  });

  it('checking an account that is waiting does not block sign-in for the shop', async () => {
    await signup();
    // One more than the limit of 10. Each try is a slow password check, hence the longer time limit.
    for (let i = 0; i < 11; i++) expect((await tryLogin()).status).toBe(403);
    await login('owner');
  }, 120_000);
});

describe('shop settings', () => {
  it('saves valid changes', async () => {
    const { token } = await login('owner');
    await request(app)
      .patch('/api/settings')
      .set(bearer(token))
      .send({ shopName: 'पूजा भंडार', maxDiscountPercent: 15 })
      .expect(200);
    const res = await request(app).get('/api/settings').set(bearer(token));
    expect(res.body.settings).toMatchObject({ shopName: 'पूजा भंडार', maxDiscountPercent: 15 });
  });

  it.each([
    { maxDiscountPercent: -1 },
    { maxDiscountPercent: 101 },
    { maxDiscountPercent: '10' },
    { unknownField: true },
    {},
  ])('rejects %j', async (body) => {
    const { token } = await login('owner');
    const res = await request(app).patch('/api/settings').set(bearer(token)).send(body);
    expect(res.status).toBe(400);
  });
});

describe('audit log', () => {
  it('records sensitive actions without storing passwords', async () => {
    const { token } = await login('owner');
    await request(app)
      .patch('/api/settings')
      .set(bearer(token))
      .send({ maxDiscountPercent: 20 })
      .expect(200);
    await request(app)
      .post('/api/users')
      .set(bearer(token))
      .send({ username: 'temp', displayName: 'Temp', password: PASSWORD, role: 'manager' })
      .expect(201);

    const res = await request(app).get('/api/audit-logs').set(bearer(token));
    const actions = res.body.logs.map((l: { action: string }) => l.action);
    expect(actions).toEqual(['user.create', 'settings.update', 'auth.login']);
    expect(res.body.logs[1].details.maxDiscountPercent).toEqual({ from: 100, to: 20 });
    expect(JSON.stringify(await AuditLog.find().lean())).not.toContain(PASSWORD);
  });
});
