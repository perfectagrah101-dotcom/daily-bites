'use strict';

// Price changes made on the admin page. The standard prices live in
// catalog.js; this store only keeps the ones the owner has changed, as
// { products: { [productId]: { [variantId]: pesewas } },
//   catering: { [packageId]: pesewas }, delivery: { [zoneId]: pesewas } }.

const fs = require('node:fs');
const path = require('node:path');
const { categories, products, cateringPackages, deliveryZones, pricedCatalog } = require('./catalog');

const MAX_PRICE = 10_000_000; // GH₵100,000 — guards against typos.

const has = (object, key) =>
  Boolean(object) && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);

const emptyOverrides = () => ({ products: {}, catering: {}, delivery: {} });

function isPrice(value, { allowZero = false } = {}) {
  return Number.isInteger(value) && value <= MAX_PRICE && (allowZero ? value >= 0 : value >= 1);
}

// Keeps only entries that match the current catalogue, so a product removed
// from catalog.js (or a hand-edited file) can never inject a bad price.
function sanitize(raw) {
  const clean = emptyOverrides();
  if (!raw || typeof raw !== 'object') return clean;
  for (const product of products) {
    const entry = has(raw.products, product.id) ? raw.products[product.id] : null;
    if (!entry) continue;
    for (const variant of product.variants) {
      if (has(entry, variant.id) && isPrice(entry[variant.id])) {
        clean.products[product.id] ||= {};
        clean.products[product.id][variant.id] = entry[variant.id];
      }
    }
  }
  for (const pack of cateringPackages) {
    if (has(raw.catering, pack.id) && isPrice(raw.catering[pack.id])) {
      clean.catering[pack.id] = raw.catering[pack.id];
    }
  }
  for (const zone of deliveryZones) {
    if (has(raw.delivery, zone.id) && isPrice(raw.delivery[zone.id], { allowZero: true })) {
      clean.delivery[zone.id] = raw.delivery[zone.id];
    }
  }
  return clean;
}

/**
 * Applies a list of changes:
 *   { kind: 'product', productId, variantId, price }
 *   { kind: 'catering', packageId, price }
 *   { kind: 'delivery', zoneId, price }
 * `price` is in pesewas; setting it back to the standard price (or null)
 * removes the override. Returns { overrides } or { fields } on bad input.
 */
function applyChanges(current, changes) {
  const fields = {};
  if (!Array.isArray(changes) || changes.length === 0) {
    return { fields: { changes: 'Nothing to save.' } };
  }
  if (changes.length > 200) return { fields: { changes: 'Too many changes at once.' } };

  const next = sanitize(JSON.parse(JSON.stringify(current)));

  changes.forEach((change, index) => {
    const key = `changes.${index}`;
    if (!change || typeof change !== 'object') {
      fields[key] = 'Invalid change.';
      return;
    }
    const reset = change.price === null;

    if (change.kind === 'product') {
      const product = products.find((p) => p.id === change.productId);
      const variant = product && product.variants.find((v) => v.id === change.variantId);
      if (!variant) {
        fields[key] = 'Unknown product or size.';
        return;
      }
      if (!reset && !isPrice(change.price)) {
        fields[key] = `${product.name} (${variant.label}) needs a price above GH₵0.`;
        return;
      }
      if (reset || change.price === variant.price) {
        if (next.products[product.id]) {
          delete next.products[product.id][variant.id];
          if (!Object.keys(next.products[product.id]).length) delete next.products[product.id];
        }
      } else {
        next.products[product.id] ||= {};
        next.products[product.id][variant.id] = change.price;
      }
      return;
    }

    if (change.kind === 'catering') {
      const pack = cateringPackages.find((p) => p.id === change.packageId);
      if (!pack) {
        fields[key] = 'Unknown catering package.';
        return;
      }
      if (!reset && !isPrice(change.price)) {
        fields[key] = `${pack.name} needs a price above GH₵0.`;
        return;
      }
      if (reset || change.price === pack.pricePerGuest) delete next.catering[pack.id];
      else next.catering[pack.id] = change.price;
      return;
    }

    if (change.kind === 'delivery') {
      const zone = deliveryZones.find((z) => z.id === change.zoneId);
      if (!zone) {
        fields[key] = 'Unknown delivery area.';
        return;
      }
      if (!reset && !isPrice(change.price, { allowZero: true })) {
        fields[key] = `${zone.label} needs a fee of GH₵0 or more.`;
        return;
      }
      if (reset || change.price === zone.fee) delete next.delivery[zone.id];
      else next.delivery[zone.id] = change.price;
      return;
    }

    fields[key] = 'Unknown kind of price.';
  });

  if (Object.keys(fields).length) return { fields };
  return { overrides: next };
}

// What the admin page shows: every price, with its standard price beside it.
function adminPriceList(overrides) {
  const priced = pricedCatalog(overrides);
  return {
    categories: categories.filter((category) => category.id !== 'all'),
    products: priced.products.map((product, index) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      photo: product.photo || '',
      variants: product.variants.map((variant, v) => ({
        id: variant.id,
        label: variant.label,
        price: variant.price,
        standardPrice: products[index].variants[v].price,
      })),
    })),
    catering: priced.cateringPackages.map((pack, index) => ({
      id: pack.id,
      name: pack.name,
      price: pack.pricePerGuest,
      standardPrice: cateringPackages[index].pricePerGuest,
      minGuests: pack.minGuests,
      maxGuests: pack.maxGuests,
    })),
    delivery: priced.deliveryZones.map((zone, index) => ({
      id: zone.id,
      label: zone.label,
      price: zone.fee,
      standardPrice: deliveryZones[index].fee,
    })),
  };
}

function createFilePriceStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let overrides = emptyOverrides();
  if (fs.existsSync(file)) {
    try {
      overrides = sanitize(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      // A damaged file falls back to the standard prices rather than crashing.
    }
  }
  let writeQueue = Promise.resolve();

  return {
    get: () => overrides,
    async set(next) {
      const clean = sanitize(next);
      const operation = writeQueue.then(async () => {
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
        await fs.promises.rename(tmp, file);
        overrides = clean;
      });
      writeQueue = operation.catch(() => {});
      return operation;
    },
  };
}

function createMemoryPriceStore(initial) {
  let overrides = sanitize(initial);
  return {
    get: () => overrides,
    async set(next) {
      overrides = sanitize(next);
    },
  };
}

module.exports = {
  MAX_PRICE,
  sanitize,
  applyChanges,
  adminPriceList,
  createFilePriceStore,
  createMemoryPriceStore,
};
