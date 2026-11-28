'use strict';

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('./lib/app');
const { createFileStore } = require('./lib/store');
const { createFilePriceStore } = require('./lib/prices');
const { createPhotoService } = require('./lib/photos');
const { createSupabaseBackends } = require('./lib/supabase');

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

const USE_SUPABASE = Boolean(process.env.SUPABASE_URL);
// On Render without a disk or Supabase, saved files are wiped on every restart.
const TEMPORARY_STORAGE = Boolean(process.env.RENDER) && !process.env.DB_FILE && !USE_SUPABASE;

async function openStorage() {
  if (USE_SUPABASE) {
    const { store, priceStore, photoBackend } = await createSupabaseBackends({
      url: process.env.SUPABASE_URL,
      key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    });
    return { store, priceStore, photos: createPhotoService({ backend: photoBackend }), where: 'Supabase' };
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
    publicUrl: process.env.PUBLIC_URL || '',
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
        'WARNING: orders, prices and photos are saved on a temporary disk and are lost on every restart. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see supabase/schema.sql), or add a Render disk and set DB_FILE.'
      );
    }
  });
}

let server = null;

function shutdown() {
  if (!server) process.exit(0);
  server.close(() => process.exit(0));
}

main().catch((error) => {
  console.error('Could not start the shop:', error.message);
  if (USE_SUPABASE) {
    console.error('Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and that supabase/schema.sql has been run.');
  }
  process.exit(1);
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
