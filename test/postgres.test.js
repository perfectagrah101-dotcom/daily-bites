'use strict';

// End-to-end test against a real Postgres database (a Neon branch).
// Runs only when TEST_DATABASE_URL is set, e.g.
//   TEST_DATABASE_URL=postgres://... npm test
// Never point it at production: it creates and deletes test data.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createApp } = require('../lib/app');
const { createPhotoService } = require('../lib/photos');

const URL_ = process.env.TEST_DATABASE_URL;
const PASSWORD = 'correct horse battery staple';

async function boot() {
  const { createPostgresBackends } = require('../lib/postgres');
  const { store, priceStore, photoBackend, close } = await createPostgresBackends({ connectionString: URL_ });
  const app = createApp({
    store,
    priceStore,
    photos: createPhotoService({ backend: photoBackend }),
    secret: 'postgres-test-secret',
    adminPassword: PASSWORD,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    await close();
  };
  return { base, cookie, store, stop };
}

test('orders, prices and photos are saved in Postgres and come back after a restart', { skip: !URL_ && 'set TEST_DATABASE_URL to run' }, async () => {
  const { migrate } = require('../lib/migrate');
  const { Client } = require('pg');
  await migrate(URL_, { logger: {} });
  // Second run must be a no-op.
  assert.deepEqual(await migrate(URL_, { logger: {} }), []);

  const { strictSsl } = require('../lib/postgres');
  const db = new Client({ connectionString: strictSsl(URL_) });
  await db.connect();
  const key = `pg-test-${Date.now()}`;
  let photoName = '';
  try {
    const first = await boot();
    const placed = await fetch(`${first.base}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ kind: 'product', productId: 'meat-pie', variantId: 'single', quantity: 2 }],
        customer: { firstName: 'Ama', lastName: 'Mensah', email: 'ama@example.com', phone: '0241234567' },
        delivery: { zoneId: 'pickup', address: 'Pick up', city: 'Tema' },
        payment: { method: 'delivery' },
        acceptTerms: true,
        idempotencyKey: key,
      }),
    });
    assert.equal(placed.status, 201);
    const number = (await placed.json()).order.number;

    const patched = await fetch(`${first.base}/api/admin/orders/${number}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
      body: JSON.stringify({ paymentStatus: 'paid' }),
    });
    assert.equal(patched.status, 200);

    const priced = await fetch(`${first.base}/api/admin/prices`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
      body: JSON.stringify({ changes: [{ kind: 'product', productId: 'combo-1', variantId: 'combo', price: 2800 }] }),
    });
    assert.equal(priced.status, 200);

    const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`jpeg ${key}`)]);
    const uploaded = await fetch(`${first.base}/api/admin/photos/meat-pie?action=add`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Cookie: first.cookie },
      body: photo,
    });
    assert.equal(uploaded.status, 200);
    await first.stop();

    // What is actually in the database.
    const row = await db.query('SELECT data FROM orders WHERE number = $1', [number]);
    assert.equal(row.rows[0].data.paymentStatus, 'paid');
    photoName = `${require('node:crypto').createHash('sha256').update(photo).digest('hex')}.jpg`;
    const files = await db.query('SELECT count(*)::int AS n FROM photo_files WHERE name = $1', [photoName]);
    assert.equal(files.rows[0].n, 1);

    // "Restart": a new server loads everything back.
    const second = await boot();
    try {
      assert.equal(second.store.get(number).paymentStatus, 'paid');
      const catalog = await (await fetch(`${second.base}/api/catalog`)).json();
      assert.equal(catalog.products.find((p) => p.id === 'combo-1').variants[0].price, 2800);
      const pie = catalog.products.find((p) => p.id === 'meat-pie');
      assert.equal(pie.photos.length, 2);
      const served = await fetch(`${second.base}${pie.photos[1]}`);
      assert.equal(served.status, 200);
      assert.deepEqual(Buffer.from(await served.arrayBuffer()), photo);

      // Removing the photo deletes its bytes from the database too.
      const removed = await fetch(`${second.base}/api/admin/photos/meat-pie`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: second.cookie },
        body: JSON.stringify({ action: 'remove', index: 1 }),
      });
      assert.equal(removed.status, 200);
      const after = await db.query('SELECT count(*)::int AS n FROM photo_files WHERE name = $1', [photoName]);
      assert.equal(after.rows[0].n, 0);
    } finally {
      await second.stop();
    }
  } finally {
    await db.query("DELETE FROM orders WHERE idempotency_key LIKE 'pg-test-%'");
    await db.query("DELETE FROM settings WHERE key IN ('prices', 'photos')");
    if (photoName) await db.query('DELETE FROM photo_files WHERE name = $1', [photoName]);
    await db.end();
  }
});
