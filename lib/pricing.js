'use strict';

const {
  CURRENCY,
  FREE_DELIVERY_THRESHOLD,
  CATERING_LEAD_DAYS,
  cateringDiscountPercent,
  pricedCatalog,
} = require('./catalog');
const {
  ValidationError,
  cleanText,
  isValidIsoDate,
  isoDate,
  addDays,
} = require('./validate');

const MAX_LINES = 40;
const MAX_QUANTITY = 99;
const MAX_FUTURE_EVENT_DAYS = 730;

function cateringPrice(pack, guests) {
  const percent = cateringDiscountPercent(guests);
  const base = pack.pricePerGuest * guests;
  const discount = Math.round((base * percent) / 100);
  return { percent, base, discount, total: base - discount };
}

function buildProductLine(raw, index, fields, catalog) {
  const product = catalog.getProduct(cleanText(raw.productId, 80));
  if (!product) {
    fields[`items.${index}`] = 'That product is no longer available.';
    return null;
  }
  const variant = catalog.getVariant(product.id, cleanText(raw.variantId, 40));
  if (!variant) {
    fields[`items.${index}`] = 'Choose a valid size for this product.';
    return null;
  }
  const quantity = Number(raw.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    fields[`items.${index}`] = `Quantity must be between 1 and ${MAX_QUANTITY}.`;
    return null;
  }
  return {
    kind: 'product',
    productId: product.id,
    name: product.name,
    variantId: variant.id,
    variantLabel: variant.label,
    quantity,
    unitPrice: variant.price,
    total: variant.price * quantity,
    discount: 0,
    art: product.art,
    color: product.color,
  };
}

function buildCateringLine(raw, index, fields, now, catalog) {
  const pack = catalog.getCateringPackage(cleanText(raw.packageId, 80));
  if (!pack) {
    fields[`items.${index}`] = 'That catering package is not available.';
    return null;
  }

  const guests = Number(raw.guests);
  if (!Number.isInteger(guests) || guests < pack.minGuests || guests > pack.maxGuests) {
    fields[`items.${index}`] =
      `${pack.name} serves ${pack.minGuests}–${pack.maxGuests} guests.`;
    return null;
  }

  const eventDate = cleanText(raw.eventDate, 10);
  if (!isValidIsoDate(eventDate)) {
    fields[`items.${index}.eventDate`] = 'Choose a valid event date.';
    return null;
  }

  const earliest = isoDate(addDays(now, CATERING_LEAD_DAYS));
  const latest = isoDate(addDays(now, MAX_FUTURE_EVENT_DAYS));
  if (eventDate < earliest) {
    fields[`items.${index}.eventDate`] =
      `Catering needs at least ${CATERING_LEAD_DAYS} days' notice.`;
    return null;
  }
  if (eventDate > latest) {
    fields[`items.${index}.eventDate`] = 'Please choose a date within the next two years.';
    return null;
  }

  const priced = cateringPrice(pack, guests);

  return {
    kind: 'catering',
    packageId: pack.id,
    name: pack.name,
    guests,
    eventDate,
    eventName: cleanText(raw.eventName, 100),
    unitPerGuest: pack.pricePerGuest,
    base: priced.base,
    discountPercent: priced.percent,
    discount: priced.discount,
    total: priced.total,
  };
}

function priceOrder({ items, zoneId }, now = new Date(), catalog = pricedCatalog()) {
  const fields = {};

  if (!Array.isArray(items) || items.length === 0) {
    fields.items = 'Add at least one item to your basket.';
  } else if (items.length > MAX_LINES) {
    fields.items = 'Too many items in one order. Please split it up.';
  }

  const zone = catalog.getZone(cleanText(zoneId, 60));
  if (!zone) fields['delivery.zoneId'] = 'Choose a delivery area.';

  const lines = [];
  if (Array.isArray(items) && items.length > 0 && items.length <= MAX_LINES) {
    items.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        fields[`items.${index}`] = 'Invalid item.';
        return;
      }
      const isCatering = raw.kind === 'catering' || Boolean(raw.packageId);
      const line = isCatering
        ? buildCateringLine(raw, index, fields, now, catalog)
        : buildProductLine(raw, index, fields, catalog);
      if (line) lines.push(line);
    });
  }

  if (Object.keys(fields).length > 0) throw new ValidationError(fields);

  const subtotal = lines.reduce(
    (sum, line) => sum + (line.kind === 'catering' ? line.base : line.total),
    0
  );
  const discount = lines.reduce((sum, line) => sum + (line.discount || 0), 0);
  const itemsTotal = subtotal - discount;

  let deliveryFee = zone.fee;
  const freeDelivery = deliveryFee > 0 && itemsTotal >= FREE_DELIVERY_THRESHOLD;
  if (freeDelivery) deliveryFee = 0;

  return {
    lines,
    zone,
    totals: {
      currency: CURRENCY,
      subtotal,
      discount,
      itemsTotal,
      deliveryFee,
      total: itemsTotal + deliveryFee,
      freeDelivery,
      freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD,
    },
  };
}

module.exports = {
  MAX_LINES,
  MAX_QUANTITY,
  cateringPrice,
  priceOrder,
};
