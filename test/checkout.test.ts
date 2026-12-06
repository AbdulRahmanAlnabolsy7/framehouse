import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/server.ts';

async function setup(t: TestContext, db = ':memory:') {
  const server = createApp(db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { if (server.listening) return new Promise<void>((r, j) => server.close(e => e ? j(e) : r())); });
  const address = server.address();
  assert(typeof address === 'object' && address);
  const get = (path: string, options?: RequestInit) => fetch('http://127.0.0.1:' + address.port + path, options);
  const buy = (...items: Array<{ productId: string, quantity: number }>) => get('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
  return { get, buy, server };
}

test('serves storefront and a catalog with three real demo SKUs', async t => {
  const { get } = await setup(t);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Place demo order/);
  assert.equal((await get('/app.js')).status, 200);
  assert.equal((await get('/styles.css')).status, 200);
  const catalog = await (await get('/api/products')).json();
  assert.equal(catalog.currency, 'EGP');
  assert.equal(catalog.products.length, 3);
});

test('checkout, tracking, and staff CLI work across separate processes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'framehouse-'));
  const db = join(dir, 'orders.sqlite');
  const { get, buy, server } = await setup(t, db);
  try {
    const placed = await buy({ productId: 'terra', quantity: 2 }, { productId: 'olive', quantity: 1 });
    assert.equal(placed.status, 201);
    const order = await placed.json();
    assert.equal(order.total, 117000);
    const trackingPath = placed.headers.get('location')!;
    assert.equal(trackingPath, '/api/orders/' + order.id);
    assert.equal((await (await get(trackingPath)).json()).status, 'confirmed');
    function advance(stage: string) {
      return spawnSync(process.execPath, ['src/status.ts', stage, order.id], { env: { ...process.env, FRAMEHOUSE_DB: db }, encoding: 'utf8' });
    }
    assert.equal(advance('delivered').status, 1);
    assert.equal(advance('shipped').status, 0);
    assert.equal((await (await get(trackingPath)).json()).status, 'shipped');
    assert.equal(advance('delivered').status, 0);
    assert.equal((await (await get(trackingPath)).json()).status, 'delivered');
    assert.equal((await get('/api/orders/guess')).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bad quantities, injected prices and invalid media types do not consume stock', async t => {
  const { get, buy } = await setup(t);
  assert.equal((await buy({ productId: 'nocturne', quantity: 0 })).status, 400);
  assert.equal((await buy({ productId: 'nocturne', quantity: 6 }, { productId: 'nocturne', quantity: 5 })).status, 400);
  assert.equal((await get('/api/orders', { method: 'POST', body: '{}' })).status, 415);
  const priceInjection = await get('/api/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"items":[{"productId":"terra","quantity":1,"price":1}]}',
  });
  assert.equal(priceInjection.status, 400);
  const { products } = await (await get('/api/products')).json();
  assert.equal(products.find((p: { id: string }) => p.id === 'terra').stock, 9);
});

test('rolls back earlier stock updates when a later cart line cannot be fulfilled', async t => {
  const { get, buy } = await setup(t);
  assert.equal((await buy({ productId: 'terra', quantity: 3 }, { productId: 'nocturne', quantity: 5 })).status, 409);
  const { products } = await (await get('/api/products')).json();
  assert.equal(products.find((p: { id: string }) => p.id === 'terra').stock, 9);
});

test('competing HTTP checkouts across SQLite connections cannot oversell final stock', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'framehouse-race-'));
  const db = join(dir, 'orders.sqlite');
  const a = await setup(t, db), b = await setup(t, db);
  try {
    const requests = Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).buy({ productId: 'nocturne', quantity: 1 }));
    const statuses = (await Promise.all(requests)).map(r => r.status);
    assert.equal(statuses.filter(x => x === 201).length, 4);
    assert.equal(statuses.filter(x => x === 409).length, 8);
    const { products } = await (await a.get('/api/products')).json();
    assert.equal(products.find((p: { id: string }) => p.id === 'nocturne').stock, 0);
  } finally {
    await Promise.all([a, b].map(({ server }) => new Promise(resolve => server.close(resolve))));
    rmSync(dir, { recursive: true, force: true });
  }
});
