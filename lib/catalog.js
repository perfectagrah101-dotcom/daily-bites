'use strict';

// Every monetary value is stored as an integer number of pesewas
// (1 GHS = 100 pesewas). The server is the single source of truth for
// prices; the browser only ever displays numbers it receives from here.

const CURRENCY = 'GHS';
const FREE_DELIVERY_THRESHOLD = 20000;
const CATERING_LEAD_DAYS = 3;

const categories = [
  { id: 'all', label: 'Everything' },
  { id: 'chips', label: 'Plantain chips' },
  { id: 'snacks', label: 'Pastries' },
  { id: 'drinks', label: 'Drinks' },
  { id: 'combos', label: 'Combos' },
];

// NOTE: prices marked "placeholder" are not confirmed by the business yet.
// Combo prices come from the Biters Jumbo Combo menu.
const products = [
  {
    id: 'plantain-chips',
    name: 'Plantain Chips',
    category: 'chips',
    description:
      'Plantain sliced thin and fried golden and crunchy in small batches. Grab a pack for yourself or a big bag to share.',
    tags: ['Bestseller'],
    art: 'bag',
    color: '#E8A317',
    photo: '/img/products/chips-small.jpg',
    variants: [
      { id: 'small', label: 'Small pack', price: 1000, photo: '/img/products/chips-small.jpg' }, // placeholder
      { id: 'medium', label: 'Medium pack', price: 2500, photo: '/img/products/chips-medium.jpg' }, // placeholder
      { id: 'big', label: 'Big bag', price: 6000, photo: '/img/products/chips-big-bag.jpg' }, // placeholder
    ],
  },
  {
    id: 'pastry-sticks',
    name: 'Crunchy Pastry Sticks',
    category: 'snacks',
    description: 'Golden, crinkle-cut pastry sticks baked crisp. Perfect with a cold drink.',
    tags: ['Freshly baked'],
    art: 'bag',
    color: '#D9B35A',
    photo: '/img/products/pastry-sticks.jpg',
    variants: [{ id: 'pack', label: 'Pack', price: 1500 }], // placeholder
  },
  {
    id: 'meat-pie',
    name: 'Meat Pie',
    category: 'snacks',
    description: 'Golden, flaky pastry baked around a savoury minced-meat filling. Filling on the go.',
    tags: ['Freshly baked'],
    art: 'bag',
    color: '#E0A63A',
    photo: '/img/products/meat-pie.jpg',
    variants: [{ id: 'single', label: '1 pie', price: 1000 }], // placeholder
  },
  {
    id: 'chin-chin',
    name: 'Chin Chin',
    category: 'snacks',
    description: 'Crunchy, golden fried chin chin in a resealable jar. Hard to stop at one handful.',
    tags: ['Crunchy'],
    art: 'bag',
    color: '#C98A4A',
    photo: '/img/products/chin-chin.jpg',
    variants: [{ id: 'jar', label: 'Jar', price: 3000 }], // placeholder
  },
  {
    id: 'shortbread-cookies',
    name: 'Shortbread Cookies',
    category: 'snacks',
    description: 'Buttery, crumbly round cookies with crinkle edges, packed in a gift box.',
    tags: ['Buttery'],
    art: 'bag',
    color: '#E8C26A',
    photo: '/img/products/shortbread-cookies.jpg',
    variants: [{ id: 'box', label: 'Box', price: 2500 }], // placeholder
  },
  {
    id: 'sobolo',
    name: 'Sobolo',
    category: 'drinks',
    description:
      'Authentic Ghanaian Sobolo: hibiscus brewed with ginger and pineapple. Spicy, natural and refreshing, served chilled.',
    tags: ['100% natural', 'Immune booster', 'Refreshing'],
    art: 'bottle',
    color: '#6E030D',
    photo: '/img/products/sobolo.jpg',
    variants: [
      { id: '500ml', label: '500 ml', price: 1500 }, // placeholder
      { id: '1l', label: '1 litre', price: 2500 }, // placeholder
    ],
  },
  {
    id: 'cocoa-drink',
    name: 'Cocoa Drink',
    category: 'drinks',
    description: 'Authentic Ghanaian cocoa drink. Creamy, rich and indulging, best enjoyed ice cold.',
    tags: ['Creamy & rich'],
    art: 'bottle',
    color: '#7B5440',
    photo: '/img/products/cocoa-drink.jpg',
    variants: [
      { id: '500ml', label: '500 ml', price: 1500 }, // placeholder
      { id: '1l', label: '1 litre', price: 2500 }, // placeholder
    ],
  },
  {
    id: 'mashed-kenkey',
    name: 'Mashed Kenkey',
    category: 'drinks',
    description:
      'Authentic Ghanaian local drink made from whole-grain kenkey. Chilled, smooth and nutrient-rich.',
    tags: ['Whole grain', 'Energy booster', 'Rehydrating'],
    art: 'bottle',
    color: '#C9A877',
    photo: '/img/products/mashed-kenkey.jpg',
    variants: [
      { id: '500ml', label: '500 ml', price: 1500 }, // placeholder
      { id: '1l', label: '1 litre', price: 2500 }, // placeholder
    ],
  },
  {
    id: 'combo-1',
    name: 'Combo 1',
    category: 'combos',
    description: '1 meat pie, 2 samosas and 2 ring doughnuts.',
    tags: ['Biters combo'],
    art: 'bag',
    color: '#D6487F',
    photo: '/img/products/combo-1.jpg',
    photoFit: 'contain',
    variants: [{ id: 'combo', label: 'Combo', price: 2500 }],
  },
  {
    id: 'combo-2',
    name: 'Combo 2',
    category: 'combos',
    description: '2 cupcakes, 2 ring doughnuts and 2 mini sausage rolls.',
    tags: ['Biters combo'],
    art: 'bag',
    color: '#D6487F',
    photo: '/img/products/combo-2.jpg',
    photoFit: 'contain',
    variants: [{ id: 'combo', label: 'Combo', price: 3000 }],
  },
  {
    id: 'combo-3',
    name: 'Combo 3',
    category: 'combos',
    description: '1 meat pie, 1 max sausage roll, 2 samosas, 1 cupcake and 2 ring doughnuts.',
    tags: ['Biters combo'],
    art: 'bag',
    color: '#D6487F',
    photo: '/img/products/combo-3.jpg',
    photoFit: 'contain',
    variants: [{ id: 'combo', label: 'Combo', price: 4500 }],
  },
  {
    id: 'combo-mega',
    name: 'Mega Combo',
    category: 'combos',
    description:
      '2 meat pies, 2 cupcakes, 2 mini sausage rolls, 2 samosas, 3 ring doughnuts and 1 drink.',
    tags: ['Best value'],
    art: 'bag',
    color: '#D6487F',
    photo: '/img/products/combo-mega.jpg',
    photoFit: 'contain',
    variants: [{ id: 'combo', label: 'Combo', price: 7500 }],
  },
];

// Package pricing is per guest. Volume discounts below are applied on top.
const cateringPackages = [
  {
    id: 'gathering',
    name: 'Small Gathering',
    description: 'Birthdays, naming ceremonies and weekend get-togethers.',
    pricePerGuest: 2500,
    minGuests: 20,
    maxGuests: 60,
    includes: [
      '1 small pack of plantain chips per guest',
      '1 × 500 ml Sobolo, Cocoa or Mashed Kenkey per guest',
      'Branded sharing bowls',
    ],
  },
  {
    id: 'celebration',
    name: 'The Celebration Spread',
    description: 'Weddings, engagements and church celebrations.',
    pricePerGuest: 3800,
    minGuests: 50,
    maxGuests: 300,
    featured: true,
    includes: [
      '1 small pack of chips per guest + sharing platters',
      '2 × 500 ml drinks per guest',
      'Ice coolers & serving staff for 4 hours',
      'Custom thank-you labels',
    ],
  },
  {
    id: 'corporate',
    name: 'Corporate & Festival',
    description: 'Conferences, product launches and outdoor festivals.',
    pricePerGuest: 3200,
    minGuests: 100,
    maxGuests: 2000,
    includes: [
      'Individually packed snack boxes',
      '1 × 500 ml drink per guest',
      'Branded stand + two attendants',
      'Co-branded packaging on request',
    ],
  },
];

const cateringDiscounts = [
  { minGuests: 500, percent: 12 },
  { minGuests: 200, percent: 8 },
  { minGuests: 100, percent: 5 },
];

const deliveryZones = [
  {
    id: 'osu-labone',
    label: 'Osu / Labone / Cantonments',
    fee: 2000,
    eta: 'Same-day if ordered before 2pm',
  },
  {
    id: 'east-legon',
    label: 'East Legon / Airport / Spintex',
    fee: 2500,
    eta: 'Next-day delivery',
  },
  {
    id: 'tema',
    label: 'Tema / Communities 1–25',
    fee: 3500,
    eta: 'Next-day delivery',
  },
  {
    id: 'kasoa-weija',
    label: 'Kasoa / Weija / Dansoman',
    fee: 3500,
    eta: 'Next-day delivery',
  },
  {
    id: 'pickup',
    label: 'Pick up in Tema Community 22',
    fee: 0,
    eta: 'Ready in 2 hours',
  },
];

const paymentMethods = [
  {
    id: 'delivery',
    label: 'Pay on delivery',
    description: 'Cash or mobile money when your order arrives.',
  },
];

const has = (object, key) =>
  Boolean(object) && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);

/**
 * The catalogue with the owner's price changes (from the admin page) applied.
 * `overrides` is { products: {id: {variantId: pesewas}}, catering: {id: pesewas},
 * delivery: {id: pesewas} }; anything missing keeps its standard price.
 */
function pricedCatalog(overrides = {}, photoOverrides = {}) {
  const productPrices = overrides.products || {};
  const cateringPrices = overrides.catering || {};
  const deliveryPrices = overrides.delivery || {};
  const productPhotos = photoOverrides.products || {};

  const pricedProducts = products.map((product) => {
    const changed = has(productPrices, product.id) ? productPrices[product.id] : null;
    const photos = has(productPhotos, product.id) ? productPhotos[product.id] : {};
    const variantPhotos = photos.variants || {};
    const gallery = Array.isArray(photos.gallery) && photos.gallery.length
      ? photos.gallery
      : product.photo
        ? [product.photo]
        : [];
    return {
      ...product,
      photo: gallery[0] || '',
      photos: gallery,
      variants: product.variants.map((variant) => {
        let out = variant;
        if (changed && has(changed, variant.id)) out = { ...out, price: changed[variant.id] };
        if (has(variantPhotos, variant.id)) out = { ...out, photo: variantPhotos[variant.id] };
        return out;
      }),
    };
  });
  const pricedPackages = cateringPackages.map((pack) =>
    has(cateringPrices, pack.id) ? { ...pack, pricePerGuest: cateringPrices[pack.id] } : pack
  );
  const pricedZones = deliveryZones.map((zone) =>
    has(deliveryPrices, zone.id) ? { ...zone, fee: deliveryPrices[zone.id] } : zone
  );

  const getProduct = (id) => pricedProducts.find((product) => product.id === id);
  return {
    products: pricedProducts,
    cateringPackages: pricedPackages,
    deliveryZones: pricedZones,
    getProduct,
    getVariant: (productId, variantId) =>
      (getProduct(productId)?.variants || []).find((variant) => variant.id === variantId),
    getCateringPackage: (id) => pricedPackages.find((pack) => pack.id === id),
    getZone: (id) => pricedZones.find((zone) => zone.id === id),
  };
}

const standard = pricedCatalog();
const { getProduct, getVariant, getCateringPackage, getZone } = standard;

function cateringDiscountPercent(guests) {
  const tier = cateringDiscounts.find((discount) => guests >= discount.minGuests);
  return tier ? tier.percent : 0;
}

function publicCatalog(priced = standard) {
  return {
    currency: CURRENCY,
    categories,
    products: priced.products,
    catering: {
      packages: priced.cateringPackages,
      discounts: cateringDiscounts,
      leadDays: CATERING_LEAD_DAYS,
    },
    delivery: {
      zones: priced.deliveryZones,
      freeThreshold: FREE_DELIVERY_THRESHOLD,
    },
    payment: {
      methods: paymentMethods,
    },
  };
}

module.exports = {
  CURRENCY,
  FREE_DELIVERY_THRESHOLD,
  CATERING_LEAD_DAYS,
  categories,
  products,
  cateringPackages,
  cateringDiscounts,
  deliveryZones,
  paymentMethods,
  getProduct,
  getVariant,
  getCateringPackage,
  getZone,
  cateringDiscountPercent,
  pricedCatalog,
  publicCatalog,
};
