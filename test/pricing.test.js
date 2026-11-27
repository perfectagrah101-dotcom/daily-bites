'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  products,
  getProduct,
  getVariant,
  cateringPackages,
  cateringDiscountPercent,
  deliveryZones,
  FREE_DELIVERY_THRESHOLD,
} = require('../lib/catalog');
const { priceOrder, cateringPrice } = require('../lib/pricing');
const { ValidationError } = require('../lib/validate');

const NOW = new Date('2026-11-23T10:00:00Z');

const productItem = (productId, variantId, quantity = 1) => ({
  kind: 'product',
  productId,
  variantId,
  quantity,
});

test('catalog has unique ids and positive integer prices', () => {
  const productIds = new Set();
  for (const product of products) {
    assert.equal(productIds.has(product.id), false, `duplicate product ${product.id}`);
    productIds.add(product.id);
    assert.ok(product.variants.length > 0);
    const variants = new Set();
    for (const variant of product.variants) {
      assert.equal(variants.has(variant.id), false, `duplicate variant ${product.id}/${variant.id}`);
      variants.add(variant.id);
      assert.ok(Number.isInteger(variant.price) && variant.price > 0);
    }
  }
  assert.equal(getProduct('nope'), undefined);
  assert.equal(getVariant('plantain-chips', 'nope'), undefined);
});

test('catering discounts hit every tier boundary', () => {
  assert.equal(cateringDiscountPercent(99), 0);
  assert.equal(cateringDiscountPercent(100), 5);
  assert.equal(cateringDiscountPercent(199), 5);
  assert.equal(cateringDiscountPercent(200), 8);
  assert.equal(cateringDiscountPercent(499), 8);
  assert.equal(cateringDiscountPercent(500), 12);
  assert.equal(cateringDiscountPercent(2000), 12);
});

test('catering price applies the correct rounded discount', () => {
  const pack = cateringPackages.find((item) => item.id === 'celebration');
  assert.equal(pack.pricePerGuest, 3800);

  const small = cateringPrice(pack, 50);
  assert.equal(small.base, 190000);
  assert.equal(small.discount, 0);
  assert.equal(small.total, 190000);

  const medium = cateringPrice(pack, 250);
  assert.equal(medium.percent, 8);
  assert.equal(medium.base, 950000);
  assert.equal(medium.discount, 76000);
  assert.equal(medium.total, 874000);
});

test('product order totals are computed from catalog prices', () => {
  const priced = priceOrder(
    {
      items: [productItem('plantain-chips', 'medium', 2), productItem('sobolo', '500ml', 1)],
      zoneId: 'osu-labone',
    },
    NOW
  );

  assert.equal(priced.lines.length, 2);
  assert.equal(priced.totals.subtotal, 6500);
  assert.equal(priced.totals.discount, 0);
  assert.equal(priced.totals.deliveryFee, 2000);
  assert.equal(priced.totals.total, 8500);
  assert.equal(priced.totals.freeDelivery, false);
});

test('delivery is waived at the free-delivery threshold', () => {
  const priced = priceOrder(
    {
      items: [
        productItem('combo-mega', 'combo', 2),
        productItem('plantain-chips', 'medium', 2),
      ],
      zoneId: 'east-legon',
    },
    NOW
  );

  assert.equal(priced.totals.subtotal, FREE_DELIVERY_THRESHOLD);
  assert.equal(priced.totals.freeDelivery, true);
  assert.equal(priced.totals.deliveryFee, 0);
  assert.equal(priced.totals.total, FREE_DELIVERY_THRESHOLD);
});

test('pickup is always free', () => {
  const priced = priceOrder(
    { items: [productItem('plantain-chips', 'small', 1)], zoneId: 'pickup' },
    NOW
  );
  assert.equal(priced.totals.deliveryFee, 0);
  assert.equal(priced.totals.total, 1000);
});

test('invalid quantities, variants and zones are rejected', () => {
  assert.throws(
    () => priceOrder({ items: [productItem('plantain-chips', 'small', 0)], zoneId: 'osu-labone' }, NOW),
    (error) => error instanceof ValidationError && Boolean(error.fields['items.0'])
  );

  assert.throws(
    () => priceOrder({ items: [productItem('plantain-chips', 'huge', 1)], zoneId: 'osu-labone' }, NOW),
    (error) => error instanceof ValidationError && Boolean(error.fields['items.0'])
  );

  assert.throws(
    () => priceOrder({ items: [productItem('plantain-chips', 'small', 1)], zoneId: 'moon' }, NOW),
    (error) => error instanceof ValidationError && Boolean(error.fields['delivery.zoneId'])
  );

  assert.throws(
    () => priceOrder({ items: [], zoneId: 'osu-labone' }, NOW),
    (error) => error instanceof ValidationError && Boolean(error.fields.items)
  );
});

test('catering lines enforce guest range and lead time', () => {
  const tooFew = {
    kind: 'catering',
    packageId: 'gathering',
    guests: 10,
    eventDate: '2026-12-10',
  };
  assert.throws(
    () => priceOrder({ items: [tooFew], zoneId: 'pickup' }, NOW),
    (error) => error instanceof ValidationError && Boolean(error.fields['items.0'])
  );

  const tooSoon = {
    kind: 'catering',
    packageId: 'celebration',
    guests: 100,
    eventDate: '2026-11-24',
  };
  assert.throws(
    () => priceOrder({ items: [tooSoon], zoneId: 'pickup' }, NOW),
    (error) =>
      error instanceof ValidationError && Boolean(error.fields['items.0.eventDate'])
  );

  const good = {
    kind: 'catering',
    packageId: 'celebration',
    guests: 100,
    eventDate: '2026-11-26',
  };
  const priced = priceOrder({ items: [good], zoneId: 'pickup' }, NOW);
  assert.equal(priced.totals.subtotal, 380000);
  assert.equal(priced.totals.discount, 19000);
  assert.equal(priced.totals.total, 361000);
});

test('every delivery zone has a fee and label', () => {
  for (const zone of deliveryZones) {
    assert.ok(zone.id && zone.label);
    assert.ok(Number.isInteger(zone.fee) && zone.fee >= 0);
  }
});
