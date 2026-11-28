'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { publicCatalog, pricedCatalog, categories } = require('./catalog');
const { createMemoryPriceStore, applyChanges, adminPriceList } = require('./prices');
const { createPhotoService } = require('./photos');
const { createOrderService } = require('./orders');
const { ValidationError } = require('./validate');
const { createRateLimiter } = require('./rate-limit');
const { createPages } = require('./pages');
const { createAdmin } = require('./admin');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const MAX_BODY_BYTES = 32 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.expose = true;
  return error;
}

function applySecurityHeaders(res, publicUrl) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (typeof publicUrl === 'string' && publicUrl.startsWith('https://')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, status, code, message, extraHeaders = {}) {
  sendJson(res, status, { error: code, message }, extraHeaders);
}

function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  sendError(res, 405, 'method_not_allowed', 'That method is not allowed here.');
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
      const first = forwarded.split(',')[0].trim();
      if (first) return first;
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (type !== 'application/json') {
      reject(httpError(415, 'unsupported_media_type', 'Send the request as application/json.'));
      req.resume();
      return;
    }

    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(httpError(413, 'payload_too_large', 'Request body is too large.'));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        reject(httpError(400, 'empty_body', 'Request body is empty.'));
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(httpError(400, 'invalid_json', 'Send a valid JSON body.'));
      }
    });

    req.on('error', reject);
  });
}

// Image uploads from the admin page: raw bytes, checked by the photo service.
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) {
      reject(httpError(415, 'unsupported_media_type', 'Send the photo as an image.'));
      req.resume();
      return;
    }
    if (Number(req.headers['content-length']) > limit) {
      reject(httpError(413, 'payload_too_large', 'That photo is too big.'));
      req.resume();
      return;
    }
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) reject(httpError(413, 'payload_too_large', 'That photo is too big.'));
      else if (size === 0) reject(httpError(400, 'empty_body', 'No photo was sent.'));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function createApp({
  store,
  secret,
  now = () => new Date(),
  publicUrl = '',
  trustProxy = false,
  logger = console,
  rateLimits = {},
  adminPassword = '',
  // True when saved files vanish on restart (e.g. Render without a disk).
  temporaryStorage = false,
  priceStore = createMemoryPriceStore(),
  photos = createPhotoService(),
  pages = createPages({ publicUrl, cache: process.env.NODE_ENV !== 'development' }),
} = {}) {
  if (!store) throw new Error('createApp requires an order store');
  if (!secret) throw new Error('createApp requires a secret');

  // Rebuilt only when the owner saves new prices.
  let pricedFor = null;
  let photosFor = null;
  let priced = null;
  function currentCatalog() {
    const overrides = priceStore.get();
    const photoOverrides = photos.get();
    if (overrides !== pricedFor || photoOverrides !== photosFor) {
      priced = pricedCatalog(overrides, photoOverrides);
      pricedFor = overrides;
      photosFor = photoOverrides;
    }
    return priced;
  }

  const orders = createOrderService({ store, secret, now, getCatalog: currentCatalog });
  const limiter = createRateLimiter({ now: () => now().getTime() });

  const limits = {
    order: rateLimits.order || { max: 12, windowMs: 60_000 },
    lookup: rateLimits.lookup || { max: 20, windowMs: 60_000 },
    lookupNumber: rateLimits.lookupNumber || { max: 8, windowMs: 60_000 },
    adminLogin: rateLimits.adminLogin || { max: 5, windowMs: 15 * 60_000 },
  };

  const admin = createAdmin({
    store,
    secret,
    password: adminPassword,
    now,
    isSecure: (req) =>
      (typeof publicUrl === 'string' && publicUrl.startsWith('https://')) ||
      (trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'),
  });

  const photoList = () => ({
    categories: categories.filter((category) => category.id !== 'all'),
    products: photos.list(),
    maxPhotos: photos.MAX_PHOTOS,
  });

  async function handleAdminApi(req, res, pathname) {
    const method = req.method;

    if (pathname === '/api/admin/session') {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);
      const authenticated = admin.isAuthenticated(req);
      return sendJson(res, 200, {
        enabled: admin.enabled,
        authenticated,
        ...(authenticated ? { temporaryStorage } : {}),
      });
    }

    if (!admin.enabled) {
      return sendError(res, 503, 'admin_disabled', 'Set ADMIN_PASSWORD on the server to turn on the admin page.');
    }

    if (method !== 'GET' && !sameOrigin(req)) {
      return sendError(res, 403, 'cross_origin', 'Cross-origin requests are not allowed.');
    }

    if (pathname === '/api/admin/login') {
      if (method !== 'POST') return methodNotAllowed(res, ['POST']);
      const ip = clientIp(req, trustProxy);
      const allowed = limiter.hit(`admin-login:${ip}`, limits.adminLogin.max, limits.adminLogin.windowMs);
      if (!allowed.allowed) return tooMany(res, allowed.retryAfter);
      const body = await readJsonBody(req);
      if (!admin.checkPassword(body && body.password)) {
        return sendError(res, 401, 'wrong_password', 'That password is not right.');
      }
      return sendJson(res, 200, { authenticated: true }, { 'Set-Cookie': admin.sessionCookie(req) });
    }

    if (pathname === '/api/admin/logout') {
      if (method !== 'POST') return methodNotAllowed(res, ['POST']);
      return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': admin.clearCookie(req) });
    }

    if (!admin.isAuthenticated(req)) {
      return sendError(res, 401, 'unauthorised', 'Please sign in again.');
    }

    if (pathname === '/api/admin/orders') {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);
      return sendJson(res, 200, { orders: admin.listOrders() });
    }

    if (pathname === '/api/admin/prices') {
      if (method === 'GET') return sendJson(res, 200, adminPriceList(priceStore.get()));
      if (method !== 'PUT') return methodNotAllowed(res, ['GET', 'PUT']);
      const body = await readJsonBody(req);
      const result = applyChanges(priceStore.get(), body && body.changes);
      if (result.fields) {
        return sendJson(res, 400, { error: 'validation_error', message: 'Check the highlighted prices.', fields: result.fields });
      }
      await priceStore.set(result.overrides);
      if (logger && typeof logger.info === 'function') logger.info(`Prices updated (${body.changes.length} change${body.changes.length === 1 ? '' : 's'}).`);
      return sendJson(res, 200, adminPriceList(priceStore.get()));
    }

    if (pathname === '/api/admin/photos') {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);
      return sendJson(res, 200, photoList());
    }

    const photoMatch = pathname.match(/^\/api\/admin\/photos\/([a-z0-9-]{1,80})$/);
    if (photoMatch) {
      let result;
      if (method === 'POST') {
        // Raw image bytes; what to do with them comes in the query string.
        const query = new URL(req.url, 'http://localhost').searchParams;
        const body = await readRawBody(req, photos.MAX_UPLOAD_BYTES);
        result = await photos.upload(photoMatch[1], body, {
          action: query.get('action') || 'add',
          index: query.get('index'),
          variantId: query.get('variant') || '',
        });
      } else if (method === 'PATCH') {
        const body = await readJsonBody(req);
        result = await photos.update(photoMatch[1], body && typeof body === 'object' ? body : {});
      } else {
        return methodNotAllowed(res, ['POST', 'PATCH']);
      }
      if (result.error) return sendError(res, result.status, 'photo_error', result.error);
      return sendJson(res, 200, photoList());
    }

    const match = pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
    if (match) {
      if (method !== 'PATCH') return methodNotAllowed(res, ['PATCH']);
      const body = await readJsonBody(req);
      const result = await admin.updateOrder(match[1], body || {});
      if (result.error === 'not_found') return sendError(res, 404, 'not_found', 'No order with that number.');
      if (result.error) {
        return sendJson(res, 400, { error: result.error, message: 'Check the highlighted fields.', fields: result.fields });
      }
      return sendJson(res, 200, result);
    }

    return sendError(res, 404, 'not_found', 'Unknown API endpoint.');
  }

  function tooMany(res, retryAfter) {
    sendError(
      res,
      429,
      'rate_limited',
      `Too many attempts. Try again in ${retryAfter} seconds.`,
      { 'Retry-After': String(retryAfter) }
    );
  }

  async function handleApi(req, res, url, pathname) {
    const method = req.method;

    if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) {
      return handleAdminApi(req, res, pathname);
    }

    if (pathname === '/api/health') {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);
      return sendJson(res, 200, {
        ok: true,
        uptime: Math.round(process.uptime()),
        ordersStored: store.size,
      });
    }

    if (pathname === '/api/catalog') {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);
      return sendJson(res, 200, publicCatalog(currentCatalog()));
    }

    if (pathname === '/api/orders') {
      if (method !== 'POST') return methodNotAllowed(res, ['POST']);
      if (!sameOrigin(req)) {
        return sendError(res, 403, 'cross_origin', 'Cross-origin orders are not allowed.');
      }

      const ip = clientIp(req, trustProxy);
      const allowed = limiter.hit(`order:${ip}`, limits.order.max, limits.order.windowMs);
      if (!allowed.allowed) return tooMany(res, allowed.retryAfter);

      const body = await readJsonBody(req);
      try {
        const result = await orders.place(body);
        sendJson(res, result.replay ? 200 : 201, result);
      } catch (error) {
        if (error instanceof ValidationError) {
          sendJson(res, 400, {
            error: 'validation_error',
            message: error.message,
            fields: error.fields,
          });
          return;
        }
        throw error;
      }
      return;
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch) {
      if (method !== 'GET') return methodNotAllowed(res, ['GET']);

      const ip = clientIp(req, trustProxy);
      const byIp = limiter.hit(`lookup:${ip}`, limits.lookup.max, limits.lookup.windowMs);
      if (!byIp.allowed) return tooMany(res, byIp.retryAfter);

      const number = String(orderMatch[1]).toUpperCase();
      const byNumber = limiter.hit(
        `lookup-number:${number}`,
        limits.lookupNumber.max,
        limits.lookupNumber.windowMs
      );
      if (!byNumber.allowed) return tooMany(res, byNumber.retryAfter);

      const token = url.searchParams.get('token') || '';
      const email = url.searchParams.get('email') || '';
      if (!token && !email) {
        return sendError(
          res,
          400,
          'missing_credentials',
          'Provide the order email or your receipt token.'
        );
      }

      const found = orders.lookup({ number, email, token });
      if (!found) {
        return sendError(
          res,
          404,
          'not_found',
          "We couldn't find an order with those details."
        );
      }
      return sendJson(res, 200, found);
    }

    return sendError(res, 404, 'not_found', 'Unknown API endpoint.');
  }

  // <img data-photo-of="<productId>" src="..."> in a page shows that
  // product's current main photo, so photos changed on the admin page
  // appear in the page copy too (e.g. the home page combo pictures).
  const livePhotoPages = new Map();
  function withLivePhotos(name, body) {
    if (!body || !body.includes('data-photo-of="')) return body;
    const catalog = currentCatalog();
    const cached = livePhotoPages.get(name);
    if (cached && cached.catalog === catalog && cached.source === body) return cached.body;
    const html = body.toString('utf8').replace(
      /data-photo-of="([a-z0-9-]+)" src="[^"]*"/g,
      (match, id) => {
        const photo = catalog.getProduct(id)?.photo;
        return photo ? `data-photo-of="${id}" src="${escapeAttr(photo)}"` : match;
      }
    );
    const out = Buffer.from(html, 'utf8');
    livePhotoPages.set(name, { catalog, source: body, body: out });
    return out;
  }

  const escapeAttr = (value) => String(value).replace(/[&"<>]/g, (ch) => `&#${ch.charCodeAt(0)};`);

  function sendHtml(req, res, status, body) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': status === 200 ? 'no-cache' : 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function serveStatic(req, res, pathname, search = '') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return methodNotAllowed(res, ['GET', 'HEAD']);
    }

    const redirect = pages.redirectFor(pathname);
    if (redirect) {
      res.writeHead(301, { Location: redirect + search, 'Cache-Control': 'no-cache' });
      return res.end();
    }

    const page = pages.routeFor(pathname);
    if (page) return sendHtml(req, res, 200, withLivePhotos(page, pages.get(page)));

    const upload = /^\/uploads\/([^/]+)$/.exec(pathname);
    if (upload) {
      const file = await photos.readUpload(upload[1]);
      if (!file) return notFound(res);
      // Names are content hashes, so a file never changes once published.
      res.writeHead(200, {
        'Content-Type': file.type,
        'Content-Length': file.body.length,
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      return res.end(req.method === 'HEAD' ? undefined : file.body);
    }

    let relative = pathname.replace(/^\/+/, '');
    if (relative === '') relative = 'index.html';

    const segments = relative.split('/');
    if (segments.some((segment) => segment.startsWith('.') || segment === '..')) {
      return notFound(res);
    }

    let filePath = path.resolve(PUBLIC_DIR, relative);
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
      return notFound(res);
    }

    let stat;
    try {
      stat = await fs.promises.stat(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        stat = await fs.promises.stat(filePath);
      }
    } catch {
      return notFound(res);
    }

    const extension = path.extname(filePath).toLowerCase();
    const type = MIME_TYPES[extension];
    if (!type) return notFound(res);

    // Pages, scripts and styles are re-checked on every visit (cheap thanks to
    // the ETag), so a new deploy shows up straight away. Images keep an hour.
    const revalidate = extension === '.html' || extension === '.js' || extension === '.css';
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': type,
      'Cache-Control': revalidate ? 'no-cache' : 'public, max-age=3600',
      ETag: etag,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) return notFound(res);
      res.destroy();
    });
    stream.pipe(res);
  }

  function notFound(res) {
    const page = pages.get('404');
    if (page) {
      res.writeHead(404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': page.length,
        'Cache-Control': 'no-store',
      });
      return res.end(page);
    }
    const body = Buffer.from(
      '<!doctype html><meta charset="utf-8"><title>Page not found — The Daily Bites &amp; Sips</title>' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>body{font-family:system-ui,sans-serif;background:#FDFAF0;color:#311913;' +
        'display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}' +
        'a{color:#A8142B;font-weight:700}</style>' +
        '<div><p style="letter-spacing:.2em;text-transform:uppercase;font-size:.75rem">404</p>' +
        '<h1>This shelf is empty.</h1><p>The page you wanted is not here.</p>' +
        '<p><a href="/">Back to The Daily Bites &amp; Sips</a></p></div>'
    );
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  return async function handler(req, res) {
    applySecurityHeaders(res, publicUrl);

    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return sendError(res, 400, 'bad_request', 'Invalid URL.');
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        await handleApi(req, res, url, pathname);
        return;
      }

      await serveStatic(req, res, pathname, url.search);
    } catch (error) {
      if (error && error.expose && error.status) {
        if (!res.headersSent) {
          sendError(res, error.status, error.code || 'bad_request', error.message);
        }
        return;
      }
      if (logger && typeof logger.error === 'function') {
        logger.error('[bella] request failed', error);
      }
      if (!res.headersSent) {
        sendError(res, 500, 'server_error', 'Something went wrong. Please try again.');
      } else {
        res.end();
      }
    }
  };
}

module.exports = { createApp, PUBLIC_DIR };
