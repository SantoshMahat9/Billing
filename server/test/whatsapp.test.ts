import { createHmac, randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Product } from '../src/models/Product.js';
import { Sale } from '../src/models/Sale.js';
import { WhatsAppMessage } from '../src/models/WhatsAppMessage.js';
import type { FetchLike } from '../src/services/whatsapp.js';
import { createUser } from '../src/services/users.js';
import type { Role } from '../src/utils/permissions.js';
import { resetDatabase } from './helpers.js';

// Meta is never called: a fake fetch records what would have been sent.

const base = { NODE_ENV: 'test', MONGODB_URI: 'set-below', JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256' };
const TOKEN = 'EAAG-test-access-token-0123456789';
const APP_SECRET = 'test-app-secret-0123456789abcdef';
const VERIFY = 'test-verify-token-0123456789';
const configured = loadEnv({
  ...base,
  WHATSAPP_ACCESS_TOKEN: TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: '1098765432',
  WHATSAPP_TEMPLATE_NAME: 'bill_with_pdf',
  WHATSAPP_TEMPLATE_LANG_EN: 'en_US',
  WHATSAPP_APP_SECRET: APP_SECRET,
  WHATSAPP_VERIFY_TOKEN: VERIFY,
});

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let tokens: Record<'owner' | 'staff' | 'staff2', string>;
let calls: { url: string; init: RequestInit }[];
let respond: (url: string) => Response | Promise<Response>;
let messageNumber: number;

const fakeFetch: FetchLike = async (input, init) => {
  calls.push({ url: String(input), init: init! });
  return respond(String(input));
};
const metaAccepts = (url: string) =>
  url.endsWith('/media')
    ? Response.json({ id: 'media-123' })
    : Response.json({
        messaging_product: 'whatsapp',
        contacts: [{ input: '+919876543210', wa_id: '919876543210' }],
        messages: [{ id: `wamid.TEST${++messageNumber}` }],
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
  calls = [];
  messageNumber = 0;
  respond = metaAccepts;
  app = createApp(configured, { fetch: fakeFetch });
  const signIn = async (username: string, role: Role) => {
    await createUser({ username, displayName: `${username} name`, password: 'password-123', role });
    const res = await request(app).post('/api/auth/login').send({ username, password: 'password-123' });
    return res.body.token as string;
  };
  tokens = {
    owner: await signIn('owner', 'owner'),
    staff: await signIn('staff', 'billing_staff'),
    staff2: await signIn('staff2', 'billing_staff'),
  };
  await request(app).patch('/api/settings').set(as('owner')).send({ shopName: 'Shri Puja Bhandar' });
});

const as = (who: keyof typeof tokens) => ({ Authorization: `Bearer ${tokens[who]}` });

async function customer(changes: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/customers')
    .set(as('owner'))
    .send({ name: 'Gupta Store', phone: '98765 43210', whatsappNumber: '98765 43210', whatsappOptIn: true, ...changes });
  expect(res.status).toBe(201);
  return res.body.customer.id as string;
}

async function bill(customerId?: string, who: keyof typeof tokens = 'staff') {
  const product = await request(app)
    .post('/api/products')
    .set(as('owner'))
    .send({ name: 'Ghee Diya', unit: 'piece', purchasePricePaise: 100, sellingPricePaise: 14500, openingStock: 100 });
  const res = await request(app)
    .post('/api/sales')
    .set(as(who))
    .send({
      idempotencyKey: randomUUID(),
      items: [{ productId: product.body.product.id, quantity: 1 }],
      expectedGrandTotalPaise: 14500,
      ...(customerId && { customerId }),
      payment: { method: 'cash' },
    });
  expect(res.status).toBe(201);
  return res.body.sale.id as string;
}

const send = (saleId: string, who: keyof typeof tokens = 'staff', key = randomUUID(), language = 'en') =>
  request(app).post(`/api/sales/${saleId}/whatsapp`).set(as(who)).send({ idempotencyKey: key, language });

const sign = (body: string, secret = APP_SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const webhook = (payload: unknown, signature?: string) => {
  const body = JSON.stringify(payload);
  return request(app)
    .post('/api/whatsapp/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', signature ?? sign(body))
    .send(body);
};
const statusUpdate = (id: string, status: string, timestamp: number, errors?: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'waba',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            statuses: [{ id, status, timestamp: String(timestamp), recipient_id: '919876543210', ...(errors && { errors }) }],
          },
        },
      ],
    },
  ],
});

describe('WhatsApp settings', () => {
  it('is off unless the token, phone number id and template are all set', async () => {
    const off = createApp(loadEnv({ ...base, WHATSAPP_ACCESS_TOKEN: '', WHATSAPP_TEMPLATE_NAME: '' }), { fetch: fakeFetch });
    const res = await request(off).get('/api/whatsapp/status').set(as('staff'));
    expect(res.body).toEqual({ enabled: false, deliveryUpdates: false });
    const saleId = await bill(await customer());
    const refused = await request(off)
      .post(`/api/sales/${saleId}/whatsapp`)
      .set(as('staff'))
      .send({ idempotencyKey: randomUUID(), language: 'en' });
    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe('WHATSAPP_NOT_CONFIGURED');
    expect(calls).toHaveLength(0);
    expect((await request(off).get('/api/whatsapp/webhook?hub.mode=subscribe')).status).toBe(404);

    expect((await request(app).get('/api/whatsapp/status').set(as('staff'))).body).toEqual({
      enabled: true,
      deliveryUpdates: true,
    });
  });

  it('refuses to start with only part of the setup', () => {
    expect(() => loadEnv({ ...base, WHATSAPP_ACCESS_TOKEN: TOKEN })).toThrow(/WHATSAPP_PHONE_NUMBER_ID/);
    expect(() => loadEnv({ ...base, WHATSAPP_ACCESS_TOKEN: TOKEN, WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TEMPLATE_NAME: 'Bill PDF' })).toThrow(
      /WHATSAPP_TEMPLATE_NAME/,
    );
  });
});

describe('sending a bill automatically', () => {
  it('uploads the PDF and sends the approved template to an opted-in customer', async () => {
    const saleId = await bill(await customer());
    const stockBefore = (await Product.findOne())!.stockMilli;

    const res = await send(saleId, 'staff', randomUUID(), 'hi');
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ status: 'accepted', to: '919876543210', language: 'hi', sentByName: 'staff name' });

    expect(calls.map((c) => c.url)).toEqual([
      'https://graph.facebook.com/v27.0/1098765432/media',
      'https://graph.facebook.com/v27.0/1098765432/messages',
    ]);
    for (const call of calls) expect((call.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);

    const form = calls[0].init.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('application/pdf');
    const file = form.get('file') as File;
    expect(file.name).toBe('INV-000001.pdf');
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');

    expect(JSON.parse(calls[1].init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '+919876543210',
      type: 'template',
      template: {
        name: 'bill_with_pdf',
        language: { code: 'hi' },
        components: [
          { type: 'header', parameters: [{ type: 'document', document: { id: 'media-123', filename: 'INV-000001.pdf' } }] },
          {
            type: 'body',
            parameters: ['Gupta Store', 'Shri Puja Bhandar', 'INV-000001', '₹145.00'].map((text) => ({ type: 'text', text })),
          },
        ],
      },
    });

    // English uses the language code the template was approved in.
    await send(saleId);
    expect(JSON.parse(calls[3].init.body as string).template.language).toEqual({ code: 'en_US' });

    const page = await request(app).get(`/api/sales/${saleId}`).set(as('staff'));
    expect(page.body.whatsappMessages.map((m: { status: string }) => m.status)).toEqual(['accepted', 'accepted']);
    expect(await Sale.countDocuments()).toBe(1);
    expect((await Product.findOne())!.stockMilli).toBe(stockBefore);

    const audit = await AuditLog.find({ action: 'whatsapp.send' });
    expect(audit).toHaveLength(2);
    expect(audit[0].details).toMatchObject({ billNumber: 'INV-000001', status: 'accepted' });
    expect(JSON.stringify([res.body, page.body, audit])).not.toContain(TOKEN);
  });

  it('only sends to customers who agreed, with a valid number', async () => {
    const walkIn = await bill();
    const noConsent = await bill(await customer({ name: 'Sharma', phone: '9123456780', whatsappNumber: '', whatsappOptIn: false }));
    const badNumber = await bill(await customer({ name: 'Verma', phone: '1234567', whatsappNumber: '' }));

    expect((await send(walkIn)).body.error.code).toBe('NO_CUSTOMER');
    expect((await send(noConsent)).body.error.code).toBe('NO_WHATSAPP_CONSENT');
    expect((await send(badNumber)).body.error.code).toBe('NO_WHATSAPP_NUMBER');
    expect(calls).toHaveLength(0);
    expect(await WhatsAppMessage.countDocuments()).toBe(0);
  });

  it('sends once when the button is pressed twice or the request is repeated', async () => {
    const saleId = await bill(await customer());
    const key = randomUUID();
    const [a, b] = await Promise.all([send(saleId, 'staff', key), send(saleId, 'staff', key)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const again = await send(saleId, 'staff', key);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(calls).toHaveLength(2); // one upload, one message
    expect(await WhatsAppMessage.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'whatsapp.send' })).toBe(1);

    const otherBill = await bill(await customer({ name: 'Other', phone: '9000000001', whatsappNumber: '' }));
    expect((await send(otherBill, 'staff', key)).body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it("lets billing staff send only their own bills", async () => {
    const saleId = await bill(await customer(), 'staff');
    expect((await send(saleId, 'staff2')).status).toBe(403);
    expect((await send(saleId, 'owner')).status).toBe(201);
  });

  it('records why Meta refused, and when it could not be reached', async () => {
    const saleId = await bill(await customer());
    respond = (url) =>
      url.endsWith('/media')
        ? Response.json({ id: 'media-1' })
        : Response.json(
            {
              error: {
                message: '(#131026) Message undeliverable',
                type: 'OAuthException',
                code: 131026,
                error_data: { messaging_product: 'whatsapp', details: 'Receiver is not a WhatsApp user' },
                fbtrace_id: 'x',
              },
            },
            { status: 400 },
          );
    const refused = await send(saleId);
    expect(refused.status).toBe(201);
    expect(refused.body.message).toMatchObject({
      status: 'failed',
      errorCode: 131026,
      errorMessage: '(#131026) Message undeliverable: Receiver is not a WhatsApp user',
    });

    respond = () => {
      throw new TypeError('fetch failed');
    };
    const offline = await send(saleId);
    expect(offline.body.message).toMatchObject({ status: 'failed', errorCode: null, errorMessage: 'WhatsApp could not be reached' });
    expect((await AuditLog.findOne({ action: 'whatsapp.send' }).sort({ _id: -1 }))!.details).toMatchObject({ status: 'failed' });
  });
});

describe('delivery updates from Meta (webhook)', () => {
  it('answers the setup check only with the right verify token', async () => {
    const ok = await request(app).get('/api/whatsapp/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '1158201444' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('1158201444');
    const wrong = await request(app).get('/api/whatsapp/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' });
    expect(wrong.status).toBe(403);
  });

  it('moves a message forward only, and ignores unsigned or forged updates', async () => {
    const saleId = await bill(await customer());
    const { message } = (await send(saleId)).body;
    const wamid = 'wamid.TEST1';
    const statusOf = async () => (await WhatsAppMessage.findById(message.id))!.status;

    expect((await webhook(statusUpdate(wamid, 'read', 1_800_000_000), 'sha256=00')).status).toBe(401);
    expect((await webhook(statusUpdate(wamid, 'read', 1_800_000_000), sign('other body'))).status).toBe(401);
    expect((await webhook(statusUpdate(wamid, 'read', 1_800_000_000), sign(JSON.stringify(statusUpdate(wamid, 'read', 1_800_000_000)), 'wrong-secret-0123456789'))).status).toBe(401);
    expect(await statusOf()).toBe('accepted');

    expect((await webhook(statusUpdate(wamid, 'sent', 1_800_000_000))).status).toBe(200);
    expect(await statusOf()).toBe('sent');
    await webhook(statusUpdate(wamid, 'read', 1_800_000_060));
    await webhook(statusUpdate(wamid, 'delivered', 1_800_000_030)); // arrives late
    await webhook(statusUpdate(wamid, 'failed', 1_800_000_090));
    const read = await WhatsAppMessage.findById(message.id);
    expect(read!.status).toBe('read');
    expect(read!.statusAt.toISOString()).toBe(new Date(1_800_000_060_000).toISOString());

    expect((await webhook(statusUpdate('wamid.UNKNOWN', 'read', 1))).status).toBe(200);
    expect((await request(app).get(`/api/sales/${saleId}`).set(as('staff'))).body.whatsappMessages[0].status).toBe('read');
  });

  it('records the reason when delivery fails', async () => {
    const saleId = await bill(await customer());
    const { message } = (await send(saleId)).body;
    await webhook(
      statusUpdate('wamid.TEST1', 'failed', 1_800_000_000, [
        { code: 131049, title: 'Message not delivered', message: 'Message not delivered', error_data: { details: 'Held for engagement' } },
      ]),
    );
    expect(await WhatsAppMessage.findById(message.id)).toMatchObject({
      status: 'failed',
      errorCode: 131049,
      errorMessage: 'Message not delivered: Held for engagement',
    });
  });
});
