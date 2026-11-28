'use strict';

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('./lib/app');
const { createFileStore } = require('./lib/store');
const { createFilePriceStore } = require('./lib/prices');
const { createPhotoService } = require('./lib/photos');
const { createPostgresBackends } = require('./lib/postgres');
const { migrate } = require('./lib/migrate');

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

// With DATABASE_URL (Neon Postgres) orders, prices and photos live in the
// database; otherwise they are files next to DB_FILE.
const USE_POSTGRES = Boolean(process.env.DATABASE_URL);
// On Render without a disk or a database, saved files are wiped on every restart.
const TEMPORARY_STORAGE = Boolean(process.env.RENDER) && !process.env.DB_FILE && !USE_POSTGRES;

async function openStorage() {
  if (USE_POSTGRES) {
    // Schema changes use the direct connection; app traffic uses the pooled one.
    await migrate(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL);
    const { store, priceStore, photoBackend, close } = await createPostgresBackends({
      connectionString: process.env.DATABASE_URL,
    });
    closeStorage = close;
    const host = new URL(process.env.DATABASE_URL).hostname;
    return { store, priceStore, photos: createPhotoService({ backend: photoBackend }), where: `Postgres (${host})` };
  }
  const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'orders.jsonl');
  return {
    store: createFileStore(DB_FILE),
    // Prices and photos changed on the admin page are kept next to the orders file.
    priceStore: createFilePriceStore(
      process.env.PRICES_FILE || path.join(path.dirname(DB_FILE), 'prices.json')
    ),
    photos: createPhotoService({
      file: path.join(path.dirname(DB_FILE), 'photos.json'),
      uploadsDir: process.env.UPLOADS_DIR || path.join(path.dirname(DB_FILE), 'uploads'),
    }),
    where: DB_FILE,
  };
}

async function main() {
  const { store, priceStore, photos, where } = await openStorage();

  const app = createApp({
    store,
    secret,
    // Render fills in RENDER_EXTERNAL_URL (the site's https address) by itself.
    publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '',
    trustProxy: process.env.TRUST_PROXY === '1',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    priceStore,
    photos,
    temporaryStorage: TEMPORARY_STORAGE,
  });

  server = http.createServer(app);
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
    console.log(`Saving orders, prices and photos in ${where} (${store.size} orders loaded).`);
    if (TEMPORARY_STORAGE) {
      console.warn(
        'WARNING: orders, prices and photos are saved on a temporary disk and are lost on every restart. Set DATABASE_URL to a Neon Postgres connection string, or add a Render disk and set DB_FILE.'
      );
    }
  });
}

let server = null;
let closeStorage = async () => {};

function shutdown() {
  const done = () => closeStorage().finally(() => process.exit(0));
  if (!server) return done();
  server.close(done);
}

main().catch((error) => {
  console.error('Could not start the shop:', error.message);
  if (USE_POSTGRES) {
    console.error('Check DATABASE_URL (and DATABASE_URL_UNPOOLED) point at your Neon database.');
  }
  process.exit(1);
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
