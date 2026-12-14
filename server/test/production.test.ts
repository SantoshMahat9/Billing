import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

// How the server behaves when it also serves the built web app, as in production.
// No database is needed for these.

function builtClient() {
  const dir = mkdtempSync(path.join(tmpdir(), 'client-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
  writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  return dir;
}

const productionApp = (extra: Record<string, string> = {}) =>
  createApp(
    loadEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'x',
      JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256',
      CLIENT_DIR: builtClient(),
      LOG_REQUESTS: '0',
      ...extra,
    }),
  );

describe('serving the app', () => {
  it('sends index.html for every page address, so links and refreshes work', async () => {
    const app = productionApp();
    for (const page of ['/', '/billing', '/bills/abc', '/reports?tab=stock']) {
      const res = await request(app).get(page);
      expect(res.status, page).toBe(200);
      expect(res.text).toContain('id="root"');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('caches built files for a year, because their names change with each build', async () => {
    const res = await request(productionApp()).get('/assets/index-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
    expect((await request(productionApp()).get('/assets/missing.js')).status).toBe(404);
  });

  it('never answers an unknown API address with the app page', async () => {
    const res = await request(productionApp()).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('sends security headers and a request id', async () => {
    const res = await request(productionApp()).get('/');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f]{8}$/);
  });

  it('logs one line per API request, without query strings or tokens', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await request(productionApp({ LOG_REQUESTS: '1' }))
        .get('/api/products?search=secret-search')
        .set('Authorization', 'Bearer not-a-real-token');
      const line = JSON.parse(log.mock.calls.at(-1)![0] as string);
      expect(line).toMatchObject({ method: 'GET', path: '/api/products', status: 401 });
      expect(JSON.stringify(line)).not.toMatch(/secret-search|not-a-real-token/);
    } finally {
      log.mockRestore();
    }
  });

  it('refuses to start with a missing app folder', () => {
    expect(() =>
      createApp(
        loadEnv({
          NODE_ENV: 'production',
          MONGODB_URI: 'x',
          JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256',
          CLIENT_DIR: path.join(tmpdir(), 'no-such-folder-xyz'),
        }),
      ),
    ).toThrow(/index\.html/);
  });
});
