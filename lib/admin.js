'use strict';

// Owner-only order management. Enabled only when ADMIN_PASSWORD is set.
// Sessions are a signed, HttpOnly cookie; no session state is kept on disk.

const crypto = require('node:crypto');
const { ORDER_RE } = require('./orders');

const COOKIE = 'dbs_admin';
const SESSION_MS = 12 * 60 * 60 * 1000;

const ORDER_STATUSES = ['confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['due_on_delivery', 'paid'];

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    out[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return out;
}

function createAdmin({ store, secret, password, now = () => new Date(), isSecure = () => false }) {
  const enabled = typeof password === 'string' && password.length > 0;
  // Changing the password changes the key, which signs everyone out.
  const key = crypto.createHmac('sha256', secret).update(`admin-session:v1:${password || ''}`).digest();

  function sign(expires) {
    return crypto.createHmac('sha256', key).update(`admin:${expires}`).digest('base64url');
  }

  function makeCookie(req, value, maxAgeSeconds) {
    const parts = [
      `${COOKIE}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSeconds}`,
    ];
    if (isSecure(req)) parts.push('Secure');
    return parts.join('; ');
  }

  function sessionCookie(req) {
    const expires = now().getTime() + SESSION_MS;
    return makeCookie(req, `${expires}.${sign(expires)}`, Math.floor(SESSION_MS / 1000));
  }

  function clearCookie(req) {
    return makeCookie(req, '', 0);
  }

  function isAuthenticated(req) {
    if (!enabled) return false;
    const raw = parseCookies(req.headers.cookie)[COOKIE];
    if (!raw) return false;
    const [expiresText, signature] = raw.split('.');
    const expires = Number(expiresText);
    if (!Number.isFinite(expires) || expires < now().getTime()) return false;
    return safeEqual(signature || '', sign(expires));
  }

  function checkPassword(candidate) {
    return enabled && typeof candidate === 'string' && safeEqual(candidate, password);
  }

  function listOrders() {
    return store
      .all()
      .map(adminOrder)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async function updateOrder(number, changes) {
    const orderNumber = String(number || '').toUpperCase();
    if (!ORDER_RE.test(orderNumber)) return { error: 'not_found' };
    const current = store.get(orderNumber);
    if (!current) return { error: 'not_found' };

    const fields = {};
    const next = { ...current, payment: { ...current.payment } };

    if (changes.status !== undefined) {
      if (!ORDER_STATUSES.includes(changes.status)) fields.status = 'Unknown order status.';
      else next.status = changes.status;
    }
    if (changes.paymentStatus !== undefined) {
      if (!PAYMENT_STATUSES.includes(changes.paymentStatus)) {
        fields.paymentStatus = 'Unknown payment status.';
      } else {
        next.paymentStatus = changes.paymentStatus;
        next.payment.status = changes.paymentStatus;
      }
    }
    if (Object.keys(fields).length) return { error: 'validation_error', fields };
    if (changes.status === undefined && changes.paymentStatus === undefined) {
      return { error: 'validation_error', fields: { status: 'Nothing to update.' } };
    }

    next.updatedAt = now().toISOString();
    await store.save(next);
    return { order: adminOrder(next) };
  }

  return { enabled, isAuthenticated, checkPassword, sessionCookie, clearCookie, listOrders, updateOrder };
}

function adminOrder(order) {
  return {
    number: order.number,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt || order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customer: { ...order.customer },
    delivery: { ...order.delivery },
    items: (order.items || []).map((item) => ({ ...item })),
    totals: { ...order.totals },
    payment: { method: order.payment?.method || '', status: order.payment?.status || '' },
  };
}

module.exports = { createAdmin, ORDER_STATUSES, PAYMENT_STATUSES };
