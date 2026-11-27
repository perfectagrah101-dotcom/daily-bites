'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createApp } = require('../lib/app');
const { createMemoryStore } = require('../lib/store');

async function startServer() {
  const app = createApp({ store: createMemoryStore(), secret: 'pages-test-secret' });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

const PAGES = [
  ['/', 'home', /Tasty treats today/],
  ['/shop', 'shop', /<h1>Bites &amp; sips<\/h1>/],
  ['/catering', 'catering', /<h1>Feed the whole celebration\.<\/h1>/],
  ['/about', 'about', /<h1>Tasty treats today,/],
  ['/faq', 'faq', /<h1>Questions, answered\.<\/h1>/],
  ['/checkout', 'checkout', /<h1>Secure checkout<\/h1>/],
];

test('each section of the site is its own page', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const titles = new Set();
  for (const [path, name, marker] of PAGES) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, marker, path);
    assert.match(html, new RegExp(`<body data-page="${name}">`), path);
    assert.doesNotMatch(html, /\{\{\w+\}\}/, `${path} has unfilled placeholders`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length >= 1, true, `${path} needs an h1`);
    titles.add(html.match(/<title>([^<]+)<\/title>/)[1]);
  }
  assert.equal(titles.size, PAGES.length, 'every page has its own title');
});

test('marks the current page in the navigation', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const html = await (await fetch(`${base}/catering`)).text();
  assert.match(html, /href="\/catering" data-nav="catering" aria-current="page"/);
  assert.doesNotMatch(html, /data-nav="shop" aria-current/);
});

test('navigation links point at pages, not in-page anchors', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const html = await (await fetch(`${base}/`)).text();
  assert.doesNotMatch(html, /href="#(shop|catering|story|faq|top)"/);
});

test('checkout is not indexed by search engines', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const html = await (await fetch(`${base}/checkout`)).text();
  assert.match(html, /<meta name="robots" content="noindex">/);
});

test('redirects old and alternative URLs to the clean ones', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const cases = [
    ['/index.html', '/'],
    ['/shop/', '/shop'],
    ['/shop.html', '/shop'],
    ['/shop.html?category=sobolo', '/shop?category=sobolo'],
    ['/story', '/about'],
  ];
  for (const [from, to] of cases) {
    const response = await fetch(`${base}${from}`, { redirect: 'manual' });
    assert.equal(response.status, 301, from);
    assert.equal(response.headers.get('location'), to, from);
  }
});

test('unknown pages get the site 404 page', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${base}/no-such-page`);
  assert.equal(response.status, 404);
  const html = await response.text();
  assert.match(html, /This shelf is empty/);
  assert.match(html, /site-header/);
});
