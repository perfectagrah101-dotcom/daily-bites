'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createApp } = require('../lib/app');
const { createMemoryStore } = require('../lib/store');
const { createPhotoService } = require('../lib/photos');

const PASSWORD = 'correct horse battery staple';
// Smallest thing that looks like a JPEG / PNG to the server.
const jpeg = (seed) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`fake-jpeg-${seed}`)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-data')]);

async function startServer(photos = createPhotoService()) {
  const app = createApp({ store: createMemoryStore(), secret: 'photo-test-secret', adminPassword: PASSWORD, photos });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  return { server, base, cookie };
}

const close = (server) => new Promise((resolve) => server.close(resolve));

test('owner can add, reorder, replace and remove product photos', async (t) => {
  const { server, base, cookie } = await startServer();
  t.after(() => close(server));

  const upload = (productId, body, query = 'action=add', headers = {}) =>
    fetch(`${base}/api/admin/photos/${productId}?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Cookie: cookie, ...headers },
      body,
    });
  const patch = (productId, body) =>
    fetch(`${base}/api/admin/photos/${productId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
  const product = async (id) =>
    (await (await fetch(`${base}/api/catalog`)).json()).products.find((p) => p.id === id);

  assert.equal((await fetch(`${base}/api/admin/photos`)).status, 401);
  assert.equal((await upload('meat-pie', jpeg(1), 'action=add', { Cookie: '' })).status, 401);
  assert.equal((await upload('meat-pie', jpeg(1), 'action=add', { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await upload('meat-pie', Buffer.from('<svg onload=alert(1)>hello world</svg>'))).status, 415);
  assert.equal((await upload('no-such-product', jpeg(1))).status, 404);

  const before = await product('meat-pie');
  assert.deepEqual(before.photos, ['/img/products/meat-pie.jpg']);

  // Add a second photo.
  const added = await upload('meat-pie', jpeg(1));
  assert.equal(added.status, 200);
  let after = await product('meat-pie');
  assert.equal(after.photos.length, 2);
  assert.equal(after.photo, '/img/products/meat-pie.jpg');
  const uploaded = after.photos[1];
  assert.match(uploaded, /^\/uploads\/[a-f0-9]{64}\.jpg$/);

  const served = await fetch(`${base}${uploaded}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), jpeg(1));

  // Make it the main photo.
  assert.equal((await patch('meat-pie', { action: 'main', index: 1 })).status, 200);
  after = await product('meat-pie');
  assert.equal(after.photo, uploaded);

  // Replace the main photo with a PNG; the old upload is cleaned up.
  assert.equal((await upload('meat-pie', png, 'action=replace&index=0', { 'Content-Type': 'image/png' })).status, 200);
  after = await product('meat-pie');
  assert.match(after.photo, /\.png$/);
  assert.equal((await fetch(`${base}${uploaded}`)).status, 404);

  // Remove one; the last photo cannot be removed.
  assert.equal((await patch('meat-pie', { action: 'remove', index: 0 })).status, 200);
  after = await product('meat-pie');
  assert.deepEqual(after.photos, ['/img/products/meat-pie.jpg']);
  assert.equal((await patch('meat-pie', { action: 'remove', index: 0 })).status, 400);

  // Per-size photo for plantain chips.
  assert.equal((await upload('plantain-chips', jpeg(2), 'action=variant&variant=small')).status, 200);
  let chips = await product('plantain-chips');
  assert.match(chips.variants.find((v) => v.id === 'small').photo, /^\/uploads\//);
  assert.equal(chips.variants.find((v) => v.id === 'big').photo, '/img/products/chips-big-bag.jpg');
  assert.equal((await patch('plantain-chips', { action: 'variant-reset', variantId: 'small' })).status, 200);
  chips = await product('plantain-chips');
  assert.equal(chips.variants.find((v) => v.id === 'small').photo, '/img/products/chips-small.jpg');

  // Put everything back.
  await upload('sobolo', jpeg(3));
  assert.equal((await patch('sobolo', { action: 'reset' })).status, 200);
  assert.deepEqual((await product('sobolo')).photos, ['/img/products/sobolo.jpg']);

  const list = await (await fetch(`${base}/api/admin/photos`, { headers: { Cookie: cookie } })).json();
  assert.ok(list.products.every((p) => !p.changed));

  assert.equal((await fetch(`${base}/uploads/../server.js`)).status, 404);
  assert.equal((await fetch(`${base}/uploads/${'a'.repeat(64)}.jpg`)).status, 404);
});

test('limits photos per product', async (t) => {
  const { server, base, cookie } = await startServer();
  t.after(() => close(server));
  let last;
  for (let i = 0; i < 8; i += 1) {
    last = await fetch(`${base}/api/admin/photos/chin-chin?action=add`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Cookie: cookie },
      body: jpeg(`limit-${i}`),
    });
  }
  assert.equal(last.status, 400);
});

test('photos survive a restart, and missing files fall back to the standard photo', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbs-photos-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const options = { file: path.join(dir, 'photos.json'), uploadsDir: path.join(dir, 'uploads') };

  const first = createPhotoService(options);
  assert.equal((await first.upload('combo-1', jpeg('persist'), { action: 'replace', index: 0 })).status, 200);
  const url = first.get().products['combo-1'].gallery[0];

  const second = createPhotoService(options);
  assert.equal(second.get().products['combo-1'].gallery[0], url);

  // A host that wiped its disk: the upload is gone, so the standard photo comes back.
  fs.rmSync(path.join(dir, 'uploads'), { recursive: true, force: true });
  const third = createPhotoService(options);
  assert.deepEqual(third.get().products, {});
});

test('home page combo pictures follow the photos set on the admin page', async (t) => {
  const { server, base, cookie } = await startServer();
  t.after(() => close(server));

  const home = async () => (await fetch(`${base}/`)).text();
  let html = await home();
  assert.ok(!html.includes('combo-menu.jpg'), 'old flyer is gone');
  assert.ok(html.includes('data-photo-of="combo-mega" src="/img/products/combo-mega.jpg"'));

  const uploaded = await fetch(`${base}/api/admin/photos/combo-mega?action=replace&index=0`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', Cookie: cookie },
    body: jpeg('mega'),
  });
  assert.equal(uploaded.status, 200);
  const url = (await (await fetch(`${base}/api/catalog`)).json()).products.find((p) => p.id === 'combo-mega').photo;
  assert.match(url, /^\/uploads\//);
  html = await home();
  assert.ok(html.includes(`data-photo-of="combo-mega" src="${url}"`));
  assert.ok(html.includes('data-photo-of="combo-3" src="/img/products/combo-3.jpg"'));
});
