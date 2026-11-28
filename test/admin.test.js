'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createApp } = require('../lib/app');
const { createMemoryStore } = require('../lib/store');

const NOW = new Date('2026-11-23T10:00:00Z');
const PASSWORD = 'correct horse battery staple';

const ORDER = {
  items: [{ kind: 'product', productId: 'plantain-chips', variantId: 'medium', quantity: 2 }],
  customer: { firstName: 'Ama', lastName: 'Mensah', email: 'ama@example.com', phone: '0241234567' },
  delivery: { zoneId: 'tema', address: 'House 12, Community 22', city: 'Tema' },
  payment: { method: 'delivery' },
  acceptTerms: true,
  idempotencyKey: 'admin-test-key-01',
};

async function startServer(options = {}) {
  const store = createMemoryStore();
  const app = createApp({ store, secret: 'admin-test-secret', now: () => NOW, ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, store, base: `http://127.0.0.1:${port}` };
}

const close = (server) => new Promise((resolve) => server.close(resolve));

const json = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function login(base, password = PASSWORD) {
  const response = await fetch(`${base}/api/admin/login`, json({ password }));
  const cookie = (response.headers.get('set-cookie') || '').split(';')[0];
  return { response, cookie };
}

test('admin is switched off without a password', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  const session = await (await fetch(`${base}/api/admin/session`)).json();
  assert.deepEqual(session, { enabled: false, authenticated: false });

  const attempt = await fetch(`${base}/api/admin/login`, json({ password: '' }));
  assert.equal(attempt.status, 503);
  assert.equal((await fetch(`${base}/api/admin/orders`)).status, 503);

  const page = await fetch(`${base}/admin`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /noindex/);
});

test('rejects wrong passwords and unauthenticated access', async (t) => {
  const { server, base } = await startServer({ adminPassword: PASSWORD });
  t.after(() => close(server));

  assert.equal((await fetch(`${base}/api/admin/orders`)).status, 401);

  const { response, cookie } = await login(base, 'nope');
  assert.equal(response.status, 401);
  assert.equal(cookie, '');

  const forged = await fetch(`${base}/api/admin/orders`, {
    headers: { Cookie: `dbs_admin=${Date.now() + 1e7}.forged` },
  });
  assert.equal(forged.status, 401);
});

test('rate limits admin login attempts', async (t) => {
  const { server, base } = await startServer({ adminPassword: PASSWORD });
  t.after(() => close(server));

  for (let i = 0; i < 5; i += 1) {
    assert.equal((await login(base, `wrong-${i}`)).response.status, 401);
  }
  assert.equal((await login(base)).response.status, 429);
});

test('owner can list orders and update status; customer sees the change', async (t) => {
  const { server, base } = await startServer({ adminPassword: PASSWORD });
  t.after(() => close(server));

  const placed = await (await fetch(`${base}/api/orders`, json(ORDER))).json();
  const number = placed.order.number;

  const { response, cookie } = await login(base);
  assert.equal(response.status, 200);
  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);

  const session = await (await fetch(`${base}/api/admin/session`, { headers: { Cookie: cookie } })).json();
  assert.equal(session.authenticated, true);

  const list = await (await fetch(`${base}/api/admin/orders`, { headers: { Cookie: cookie } })).json();
  assert.equal(list.orders.length, 1);
  assert.equal(list.orders[0].customer.phone, '0241234567');
  assert.equal(list.orders[0].status, 'confirmed');

  const patch = (body) =>
    fetch(`${base}/api/admin/orders/${number}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });

  assert.equal((await patch({ status: 'teleported' })).status, 400);

  const updated = await patch({ status: 'out_for_delivery', paymentStatus: 'paid' });
  assert.equal(updated.status, 200);
  const body = await updated.json();
  assert.equal(body.order.status, 'out_for_delivery');
  assert.equal(body.order.paymentStatus, 'paid');

  const tracked = await (
    await fetch(`${base}/api/orders/${number}?email=ama@example.com`)
  ).json();
  assert.equal(tracked.order.status, 'out_for_delivery');
  assert.equal(tracked.order.paymentStatus, 'paid');

  const crossSite = await fetch(`${base}/api/admin/orders/${number}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://evil.example' },
    body: JSON.stringify({ status: 'cancelled' }),
  });
  assert.equal(crossSite.status, 403);

  const out = await fetch(`${base}/api/admin/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
});

test('updates survive a restart of the file store', async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createFileStore } = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbs-admin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'orders.jsonl');

  const first = createFileStore(file);
  await first.save({ number: 'BSN-AAAAAAAA', status: 'confirmed', idempotencyKey: 'k-12345678' });
  await first.save({ number: 'BSN-AAAAAAAA', status: 'delivered', idempotencyKey: 'k-12345678' });

  const second = createFileStore(file);
  assert.equal(second.size, 1);
  assert.equal(second.get('BSN-AAAAAAAA').status, 'delivered');
});

test('owner can change prices; shop and orders use them', async (t) => {
  const { server, base } = await startServer({ adminPassword: PASSWORD });
  t.after(() => close(server));

  const put = (cookie, changes, headers = {}) =>
    fetch(`${base}/api/admin/prices`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: JSON.stringify({ changes }),
    });

  assert.equal((await fetch(`${base}/api/admin/prices`)).status, 401);
  assert.equal((await put('', [{ kind: 'product', productId: 'combo-1', variantId: 'combo', price: 1 }])).status, 401);

  const { cookie } = await login(base);
  const list = await (await fetch(`${base}/api/admin/prices`, { headers: { Cookie: cookie } })).json();
  const chips = list.products.find((p) => p.id === 'plantain-chips');
  assert.deepEqual(
    chips.variants.find((v) => v.id === 'medium'),
    { id: 'medium', label: 'Medium pack', price: 2500, standardPrice: 2500 }
  );
  assert.ok(list.catering.length > 0 && list.delivery.length > 0);

  // Bad input is rejected and nothing is saved.
  for (const bad of [
    [{ kind: 'product', productId: 'plantain-chips', variantId: 'medium', price: 0 }],
    [{ kind: 'product', productId: 'plantain-chips', variantId: 'medium', price: 12.5 }],
    [{ kind: 'product', productId: 'plantain-chips', variantId: 'medium', price: '3000' }],
    [{ kind: 'product', productId: 'nope', variantId: 'medium', price: 3000 }],
    [{ kind: 'delivery', zoneId: 'tema', price: -1 }],
    [{ kind: 'product', productId: '__proto__', variantId: 'x', price: 3000 }],
    [],
  ]) {
    assert.equal((await put(cookie, bad)).status, 400, JSON.stringify(bad));
  }

  const crossSite = await put(cookie, [{ kind: 'product', productId: 'combo-1', variantId: 'combo', price: 100 }], {
    Origin: 'https://evil.example',
  });
  assert.equal(crossSite.status, 403);

  const saved = await put(cookie, [
    { kind: 'product', productId: 'plantain-chips', variantId: 'medium', price: 3000 },
    { kind: 'catering', packageId: 'gathering', price: 2700 },
    { kind: 'delivery', zoneId: 'tema', price: 0 },
  ]);
  assert.equal(saved.status, 200);
  const after = await saved.json();
  const medium = after.products.find((p) => p.id === 'plantain-chips').variants.find((v) => v.id === 'medium');
  assert.equal(medium.price, 3000);
  assert.equal(medium.standardPrice, 2500);
  assert.equal(after.delivery.find((z) => z.id === 'tema').price, 0);

  const catalog = await (await fetch(`${base}/api/catalog`)).json();
  assert.equal(
    catalog.products.find((p) => p.id === 'plantain-chips').variants.find((v) => v.id === 'medium').price,
    3000
  );
  assert.equal(catalog.catering.packages.find((p) => p.id === 'gathering').pricePerGuest, 2700);
  assert.equal(catalog.delivery.zones.find((z) => z.id === 'tema').fee, 0);

  // 2 × GH₵30 chips, free Tema delivery.
  const placed = await (await fetch(`${base}/api/orders`, json(ORDER))).json();
  assert.equal(placed.order.totals.subtotal, 6000);
  assert.equal(placed.order.totals.deliveryFee, 0);
  assert.equal(placed.order.totals.total, 6000);

  // Setting a price back to standard clears the change.
  const reset = await (
    await put(cookie, [{ kind: 'product', productId: 'plantain-chips', variantId: 'medium', price: null }])
  ).json();
  assert.equal(reset.products.find((p) => p.id === 'plantain-chips').variants.find((v) => v.id === 'medium').price, 2500);
});

test('price changes survive a restart', async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createFilePriceStore, applyChanges } = require('../lib/prices');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbs-prices-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'prices.json');

  const first = createFilePriceStore(file);
  const { overrides } = applyChanges(first.get(), [{ kind: 'product', productId: 'combo-mega', variantId: 'combo', price: 8000 }]);
  await first.set(overrides);

  const second = createFilePriceStore(file);
  assert.deepEqual(second.get().products, { 'combo-mega': { combo: 8000 } });

  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(createFilePriceStore(file).get().products, {});
});

test('scripts and styles are re-checked so new deploys show at once', async (t) => {
  const { server, base } = await startServer();
  t.after(() => close(server));

  for (const file of ['/app.js', '/styles.css', '/admin/admin.js', '/admin/admin.css']) {
    const first = await fetch(`${base}${file}`);
    assert.equal(first.status, 200, file);
    assert.equal(first.headers.get('cache-control'), 'no-cache', file);
    const etag = first.headers.get('etag');
    assert.ok(etag, file);
    await first.arrayBuffer();
    const again = await fetch(`${base}${file}`, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304, file);
  }

  const admin = await (await fetch(`${base}/admin/`)).text();
  assert.match(admin, /admin\.js\?v=\d+/);
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /app\.js\?v=\d+/);
});

test('signed-in owner is told when storage is temporary', async (t) => {
  const { server, base } = await startServer({ adminPassword: PASSWORD, temporaryStorage: true });
  t.after(() => close(server));
  const outside = await (await fetch(`${base}/api/admin/session`)).json();
  assert.equal(outside.temporaryStorage, undefined);
  const { cookie } = await login(base);
  const inside = await (await fetch(`${base}/api/admin/session`, { headers: { Cookie: cookie } })).json();
  assert.equal(inside.temporaryStorage, true);
});

test('pages show the round logo and, with a public address, a share picture', () => {
  const { createPages } = require('../lib/pages');
  const withUrl = createPages({ publicUrl: 'https://shop.example' }).get('home').toString('utf8');
  assert.match(withUrl, /<img class="brand-badge" src="\/img\/logo-badge\.webp"/);
  assert.match(withUrl, /<meta property="og:image" content="https:\/\/shop\.example\/img\/logo-share\.jpg">/);
  assert.match(withUrl, /<meta property="og:title" content="The Daily Bites/);
  assert.match(withUrl, /<link rel="icon" href="\/img\/favicon-64\.png"/);
  const withoutUrl = createPages({ publicUrl: '' }).get('home').toString('utf8');
  assert.ok(!withoutUrl.includes('og:image'));
});

test('pages carry the logo splash screen and the home-screen app details', async () => {
  const { createPages } = require('../lib/pages');
  const html = createPages({ publicUrl: '' }).get('home').toString('utf8');
  assert.match(html, /<script src="\/splash\.js\?v=\d+"><\/script>/);
  assert.match(html, /<div class="splash" aria-hidden="true">\s*<div class="splash-logo">[\s\S]*?<img src="\/img\/logo-badge-512\.webp"/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  const manifest = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'manifest.webmanifest'), 'utf8'));
  for (const icon of manifest.icons) {
    assert.ok(require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'public', icon.src)), icon.src);
  }
});
