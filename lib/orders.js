'use strict';

const crypto = require('node:crypto');
const { priceOrder } = require('./pricing');
const {
  ValidationError,
  cleanText,
  cleanMultiline,
  isValidEmail,
  normalizeEmail,
  normalizePhone,
  isValidPhone,
  luhnCheck,
  cardBrand,
  parseExpiry,
  isValidIsoDate,
  isoDate,
  addDays,
} = require('./validate');

const ORDER_RE = /^BSN-[A-Z2-9]{8}$/;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_.:-]{8,100}$/;
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’ .-]*$/u;
const NUMBER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function makeToken(secret, order) {
  return crypto
    .createHmac('sha256', secret)
    .update(`bella-receipt:v1:${order.number}:${normalizeEmail(order.customer.email)}`)
    .digest('base64url')
    .slice(0, 24);
}

function publicOrder(order) {
  return {
    number: order.number,
    createdAt: order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customer: { ...order.customer },
    delivery: { ...order.delivery },
    items: order.items.map((item) => ({ ...item })),
    totals: { ...order.totals },
    payment: {
      method: order.payment.method,
      status: order.payment.status,
      brand: order.payment.brand || '',
      last4: order.payment.last4 || '',
      reference: order.payment.reference || '',
    },
  };
}

function createOrderService({ store, secret, now = () => new Date() }) {
  if (!store) throw new Error('createOrderService requires a store');
  if (!secret) throw new Error('createOrderService requires a secret');

  function newOrderNumber() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      let suffix = '';
      for (let i = 0; i < 8; i += 1) {
        suffix += NUMBER_ALPHABET[crypto.randomInt(NUMBER_ALPHABET.length)];
      }
      const number = `BSN-${suffix}`;
      if (!store.get(number)) return number;
    }
    throw new Error('Could not allocate an order number');
  }

  async function place(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError({ form: 'Invalid order request.' });
    }

    const nowDate = now();
    const fields = {};

    let idempotencyKey = '';
    if (payload.idempotencyKey !== undefined) {
      if (
        typeof payload.idempotencyKey === 'string' &&
        IDEMPOTENCY_RE.test(payload.idempotencyKey.trim())
      ) {
        idempotencyKey = payload.idempotencyKey.trim();
      } else {
        fields.idempotencyKey = 'Invalid request key.';
      }
    }

    if (idempotencyKey) {
      const existing = store.findByIdempotency(idempotencyKey);
      if (existing) {
        return {
          order: publicOrder(existing),
          token: makeToken(secret, existing),
          replay: true,
        };
      }
    }

    const customerRaw = payload.customer && typeof payload.customer === 'object'
      ? payload.customer
      : {};
    const deliveryRaw = payload.delivery && typeof payload.delivery === 'object'
      ? payload.delivery
      : {};
    const paymentRaw = payload.payment && typeof payload.payment === 'object'
      ? payload.payment
      : {};

    let priced = null;
    try {
      priced = priceOrder(
        { items: payload.items, zoneId: deliveryRaw.zoneId },
        nowDate
      );
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      Object.assign(fields, error.fields);
    }

    const firstName = cleanText(customerRaw.firstName, 60);
    const lastName = cleanText(customerRaw.lastName, 60);
    const email = normalizeEmail(customerRaw.email);
    const phone = normalizePhone(customerRaw.phone);

    if (!firstName) fields['customer.firstName'] = 'Enter your first name.';
    else if (!NAME_RE.test(firstName)) fields['customer.firstName'] = 'Use letters only for your name.';

    if (!lastName) fields['customer.lastName'] = 'Enter your last name.';
    else if (!NAME_RE.test(lastName)) fields['customer.lastName'] = 'Use letters only for your name.';

    if (!isValidEmail(email)) fields['customer.email'] = 'Enter a valid email address.';

    if (!isValidPhone(phone)) {
      fields['customer.phone'] = 'Enter a valid phone number, e.g. 024 123 4567.';
    }

    const address = cleanText(deliveryRaw.address, 160);
    const city = cleanText(deliveryRaw.city, 80);
    const landmark = cleanText(deliveryRaw.landmark, 120);
    const notes = cleanMultiline(deliveryRaw.notes, 300);
    const preferredDate = cleanText(deliveryRaw.preferredDate, 10);

    if (address.length < 5) {
      fields['delivery.address'] = 'Enter your street address and house number.';
    }
    if (city.length < 2) {
      fields['delivery.city'] = 'Enter your area or city.';
    }
    if (preferredDate) {
      const today = isoDate(nowDate);
      const latest = isoDate(addDays(nowDate, 120));
      if (!isValidIsoDate(preferredDate)) {
        fields['delivery.preferredDate'] = 'Choose a valid delivery date.';
      } else if (preferredDate < today) {
        fields['delivery.preferredDate'] = 'Delivery date cannot be in the past.';
      } else if (preferredDate > latest) {
        fields['delivery.preferredDate'] = 'Please choose a date within 120 days.';
      }
    }

    let method = cleanText(paymentRaw.method, 20);
    let brand = '';
    let last4 = '';
    let reference = '';
    let paymentStatus = '';

    if (method === 'card') {
      const cardRaw = paymentRaw.card && typeof paymentRaw.card === 'object'
        ? paymentRaw.card
        : {};
      const cardName = cleanText(cardRaw.name, 80);
      const cardNumber = String(cardRaw.number || '').replace(/\s+/g, '');
      const expiry = cleanText(cardRaw.expiry, 10);
      const cvc = String(cardRaw.cvc || '').replace(/\s+/g, '');

      if (!cardName || cardName.length < 2) {
        fields['payment.card.name'] = 'Enter the name shown on the card.';
      }
      if (!/^\d{12,19}$/.test(cardNumber) || !luhnCheck(cardNumber)) {
        fields['payment.card.number'] = 'Enter a valid card number.';
      }
      if (!parseExpiry(expiry, nowDate)) {
        fields['payment.card.expiry'] = 'Use a future expiry in MM/YY format.';
      }
      if (!/^\d{3,4}$/.test(cvc)) {
        fields['payment.card.cvc'] = 'Enter the 3 or 4 digit security code.';
      }

      brand = cardBrand(cardNumber);
      last4 = cardNumber.slice(-4);
      reference = `DEMO-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      paymentStatus = 'paid';

      // Card data is intentionally never stored or logged: only the brand,
      // last four digits and a simulated reference survive this block.
    } else if (method === 'delivery') {
      paymentStatus = 'due_on_delivery';
    } else {
      method = '';
      fields['payment.method'] = 'Choose how you would like to pay.';
    }

    if (payload.acceptTerms !== true) {
      fields.acceptTerms = 'Please accept the delivery and returns policy.';
    }

    if (Object.keys(fields).length > 0) throw new ValidationError(fields);
    if (!priced) throw new ValidationError({ form: 'We could not price this order.' });

    const number = newOrderNumber();
    const order = {
      number,
      createdAt: nowDate.toISOString(),
      status: 'confirmed',
      paymentStatus,
      idempotencyKey,
      customer: { firstName, lastName, email, phone },
      delivery: {
        zoneId: priced.zone.id,
        zoneLabel: priced.zone.label,
        address,
        city,
        landmark,
        notes,
        preferredDate,
        fee: priced.totals.deliveryFee,
        estimate: priced.zone.eta,
      },
      items: priced.lines,
      totals: priced.totals,
      payment: { method, status: paymentStatus, brand, last4, reference },
      acceptTerms: true,
    };

    await store.save(order);

    return { order: publicOrder(order), token: makeToken(secret, order), replay: false };
  }

  function lookup({ number, email, token }) {
    const orderNumber = cleanText(number, 20).toUpperCase();
    if (!ORDER_RE.test(orderNumber)) return null;

    const order = store.get(orderNumber);
    if (!order) return null;

    let authorised = false;
    if (token) {
      authorised = safeEqual(token, makeToken(secret, order));
    } else if (email) {
      authorised = safeEqual(normalizeEmail(email), normalizeEmail(order.customer.email));
    }

    if (!authorised) return null;
    return { order: publicOrder(order), token: makeToken(secret, order) };
  }

  return { place, lookup };
}

module.exports = { createOrderService, ORDER_RE };
