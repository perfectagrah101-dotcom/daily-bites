'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createApp } = require('../lib/app');
const { createMemoryStore } = require('../lib/store');

const NOW = new Date('2026-11-23T10:00:00Z');

function makePayload(overrides = {}) {
  return {
    items: [
      { kind: 'product', productId: 'plantain-chips', variantId: 'medium', quantity: 2 },
    ],
    customer: {
      firstName: 'Ama',
      lastName: 'Mensah',
      email: 'ama@example.com',
      phone: '0241234567',
    },
    delivery: {
      zoneId: 'osu-labone',
      address: '12 Oxford Street, Osu',
      city: 'Accra',
    },
    payment: {
      method: 'card',
      card: { number: '4242424242424242', name: 'Ama Mensah', expiry: '12/30', cvc: '123' },
    },
    acceptTerms: true,
    idempotencyKey: 'http-test-key-01',
    ...overrides,
  };
}

async function startServer(options = {}) {
  const store = createMemoryStore();
  const app = createApp({
    store,
    secret: 'http-test-secret-value',
    now: () => NOW,
    ...options,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, store, base: `http://127.0.0.1:${port}` };
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test('serves the catalog and the storefront', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /<!doctype html>/i);

  const response = await fetch(`${base}/api/catalog`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');

  const catalog = await response.json();
  assert.equal(catalog.currency, 'GHS');
  assert.ok(catalog.products.length >= 9);
  assert.ok(catalog.catering.packages.length === 3);
  assert.ok(catalog.delivery.zones.length >= 4);
});

test('places an order and lets the buyer look it up', async (t) => {
  const { server, store, base } = await startServer();
  t.after(() => close(server));

  const response = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(makePayload()),
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const created = await response.json();
  assert.match(created.order.number, /^BSN-[A-Z2-9]{8}$/);
  assert.equal(created.order.totals.total, 7000);
  assert.equal(created.order.payment.last4, '4242');
  assert.ok(created.token);
  assert.equal(store.size, 1);
  assert.equal(JSON.stringify(created).includes('4242424242424242'), false);

  const lookup = await fetch(
    `${base}/api/orders/${created.order.number}?email=AMA@example.com`
  );
  assert.equal(lookup.status, 200);
  const found = await lookup.json();
  assert.equal(found.order.number, created.order.number);

  const byToken = await fetch(
    `${base}/api/orders/${created.order.number}?token=${encodeURIComponent(created.token)}`
  );
  assert.equal(byToken.status, 200);

  const wrong = await fetch(
    `${base}/api/orders/${created.order.number}?email=someone@example.com`
  );
  assert.equal(wrong.status, 404);

  const missing = await fetch(`${base}/api/orders/${created.order.number}`);
  assert.equal(missing.status, 400);
});

test('returns structured validation errors and ignores tampering', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  const response = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      makePayload({
        customer: { firstName: '', lastName: 'Mensah', email: 'bad', phone: '123' },
        acceptTerms: false,
        idempotencyKey: 'http-test-key-02',
      })
    ),
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, 'validation_error');
  assert.ok(body.fields['customer.email']);
  assert.ok(body.fields.acceptTerms);

  const tampered = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      makePayload({
        items: [
          { kind: 'product', productId: 'plantain-chips', variantId: 'medium', quantity: 2, price: 1 },
        ],
        idempotencyKey: 'http-test-key-03',
      })
    ),
  });
  assert.equal(tampered.status, 201);
  const order = await tampered.json();
  assert.equal(order.order.totals.total, 7000);
});

test('enforces content type, body format, origin and API methods', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  const noType = await fetch(`${base}/api/orders`, { method: 'POST', body: '{}' });
  assert.equal(noType.status, 415);

  const badJson = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{oops',
  });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, 'invalid_json');

  const crossOrigin = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example',
    },
    body: JSON.stringify(makePayload({ idempotencyKey: 'http-test-key-04' })),
  });
  assert.equal(crossOrigin.status, 403);

  const wrongMethod = await fetch(`${base}/api/orders`);
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');

  const unknown = await fetch(`${base}/api/does-not-exist`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, 'not_found');
});

test('blocks path traversal and unknown files', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  const traversal = await fetch(`${base}/%2e%2e/server.js`);
  assert.equal(traversal.status, 404);

  const dotfile = await fetch(`${base}/.env`);
  assert.equal(dotfile.status, 404);

  const unknown = await fetch(`${base}/not-a-file.xyz`);
  assert.equal(unknown.status, 404);
});

test('rate limits repeated order attempts', async (t) => {
  const { server, base } = await startServer({
    rateLimits: { order: { max: 2, windowMs: 60_000 } },
  });
  t.after(() => close(server));

  const attempt = (key) =>
    fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload({ idempotencyKey: key })),
    });

  assert.equal((await attempt('rate-key-0001')).status, 201);
  assert.equal((await attempt('rate-key-0002')).status, 201);
  const limited = await attempt('rate-key-0003');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('idempotent retries return the same order', async (t) => {
  const { server, store, base } = await startServer();
  t.after(() => close(server));

  const body = JSON.stringify(makePayload({ idempotencyKey: 'retry-key-0001' }));
  const first = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const second = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });

  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  const a = await first.json();
  const b = await second.json();
  assert.equal(a.order.number, b.order.number);
  assert.equal(store.size, 1);
});
