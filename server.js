'use strict';

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('./lib/app');
const { createFileStore } = require('./lib/store');
const { createFilePriceStore } = require('./lib/prices');
const { createPhotoService } = require('./lib/photos');

const PORT = Number(process.env.PORT) || 3000;
// Locally the shop only listens on this computer. On a host such as Render
// (which sets RENDER=true) it must listen on all interfaces to be reachable.
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');

let secret = process.env.APP_SECRET;
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  console.warn(
    'APP_SECRET is not set; using an ephemeral secret. Receipt tokens reset when the server restarts.'
  );
}

const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'orders.jsonl');
const store = createFileStore(DB_FILE);
// Prices changed on the admin page are kept next to the orders file.
const priceStore = createFilePriceStore(
  process.env.PRICES_FILE || path.join(path.dirname(DB_FILE), 'prices.json')
);
// Photos uploaded on the admin page, also next to the orders file.
const photos = createPhotoService({
  file: path.join(path.dirname(DB_FILE), 'photos.json'),
  uploadsDir: process.env.UPLOADS_DIR || path.join(path.dirname(DB_FILE), 'uploads'),
});

const app = createApp({
  store,
  secret,
  publicUrl: process.env.PUBLIC_URL || '',
  trustProxy: process.env.TRUST_PROXY === '1',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  priceStore,
  photos,
  // On Render, files outside a mounted disk are wiped on every restart/deploy.
  temporaryStorage: Boolean(process.env.RENDER) && !process.env.DB_FILE,
});

const server = http.createServer(app);
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

server.on('clientError', (error, socket) => {
  if (!socket.writable) return;
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

server.listen(PORT, HOST, () => {
  console.log(`The Daily Bites & Sips is open at http://${HOST}:${PORT}`);
  console.log(
    process.env.ADMIN_PASSWORD
      ? 'Admin page: /admin'
      : 'Admin page is off. Set ADMIN_PASSWORD to turn it on.'
  );
  if (process.env.RENDER && !process.env.DB_FILE) {
    console.warn(
      'WARNING: DB_FILE is not set, so orders, prices and photos are saved on a temporary disk and are lost on every restart. Add a Render disk at /var/data and set DB_FILE=/var/data/orders.jsonl.'
    );
  }
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
