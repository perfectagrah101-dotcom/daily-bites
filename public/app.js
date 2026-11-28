(() => {
  'use strict';

  /* ------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------ */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  const esc = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ESCAPE_MAP[char]);

  const icon = (name, cls = '') =>
    `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

  const money = (pesewas) => {
    const value = Number(pesewas || 0) / 100;
    return `GH₵${value.toLocaleString('en-GH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  // GH₵25 for whole cedis, GH₵25.50 otherwise (used for short menu prices).
  const shortMoney = (pesewas) =>
    Number(pesewas) % 100 === 0 ? `GH₵${(Number(pesewas) / 100).toLocaleString('en-GH')}` : money(pesewas);

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’ .-]*$/u;
  const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  const STORAGE = {
    cart: 'bellas.cart.v1',
    zone: 'bellas.zone.v1',
    orders: 'bellas.orders.v1',
  };

  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function readStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage can be unavailable */
    }
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }

  function isoDateLocal(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function addDaysLocal(date, days) {
    const copy = new Date(date);
    copy.setDate(copy.getDate() + days);
    return copy;
  }

  function isValidIsoDate(value) {
    if (typeof value !== 'string') return false;
    const match = value.match(ISO_DATE_RE);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }

  function formatDate(value, long = false) {
    if (!value) return '';
    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-GB', {
      weekday: long ? 'short' : undefined,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function normalizePhone(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.startsWith('233') && digits.length === 12) digits = `0${digits.slice(3)}`;
    if (digits.length === 9) digits = `0${digits}`;
    return digits;
  }

  function luhnCheck(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length < 12 || digits.length > 19) return false;
    let sum = 0;
    let double = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let digit = Number(digits[i]);
      if (double) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      double = !double;
    }
    return sum % 10 === 0;
  }

  function cardBrand(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (/^4/.test(digits)) return 'Visa';
    if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
    if (/^3[47]/.test(digits)) return 'American Express';
    if (/^6(?:011|5)/.test(digits)) return 'Discover';
    return 'Card';
  }

  function expiryIsValid(value) {
    const match = String(value || '')
      .trim()
      .match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/);
    if (!match) return false;
    const month = Number(match[1]);
    let year = Number(match[2]);
    if (match[2].length === 2) year += 2000;
    if (month < 1 || month > 12) return false;
    const endOfMonth = Date.UTC(year, month, 1);
    return endOfMonth > Date.now();
  }

  function hexToRgba(hex, alpha) {
    const value = String(hex || '').replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const num = Number.parseInt(full, 16);
    if (!Number.isFinite(num)) return `rgba(240, 180, 41, ${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function shadeHex(hex, amount) {
    const value = String(hex || '#F0B429').replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const num = Number.parseInt(full, 16);
    const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * (1 + amount))));
    const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * (1 + amount))));
    const b = Math.max(0, Math.min(255, Math.round((num & 255) * (1 + amount))));
    return `rgb(${r}, ${g}, ${b})`;
  }

  /* ------------------------------------------------------------------
     Product illustrations
     ------------------------------------------------------------------ */

  let artId = 0;

  function bagArt(color, label) {
    const id = `bag${++artId}`;
    const light = shadeHex(color, 0.2);
    const dark = shadeHex(color, -0.26);
    const word = esc(String(label || 'PLANTAIN').toUpperCase().slice(0, 10));
    return `<svg class="product-art" viewBox="0 0 240 264" role="presentation" aria-hidden="true">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${light}"/>
          <stop offset="0.55" stop-color="${color}"/>
          <stop offset="1" stop-color="${dark}"/>
        </linearGradient>
        <linearGradient id="${id}-label" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#FDFAF0"/>
          <stop offset="1" stop-color="#F6E8D3"/>
        </linearGradient>
      </defs>
      <ellipse cx="120" cy="248" rx="72" ry="9" fill="rgba(76,15,34,0.16)"/>
      <path d="M58 52h124l14 168c0.7 9-6 16-15 16H60c-9 0-15.7-7-15-16L58 52Z" fill="url(#${id})"/>
      <path d="M60 50h120l-4 9h-5l-3-6-4 6h-7l-3-6-4 6h-7l-3-6-4 6h-7l-3-6-4 6h-7l-3-6-4 6h-7l-3-6-4 6H63l-3-9Z" fill="${light}" opacity="0.92"/>
      <path d="M58 52h124l-5 16H63l-5-16Z" fill="${dark}" opacity="0.38"/>
      <path d="M58 52c6 40 9 108 9 168 0 6 3 10 8 12-6 3-13 0-13.5-8L48 52h10Z" fill="#FFFDF7" opacity="0.2"/>
      <path d="M170 68c3 34 4 100 1 152 4-2 6-6 6-12L183 68h-13Z" fill="${dark}" opacity="0.18"/>
      <rect x="72" y="108" width="96" height="82" rx="11" fill="url(#${id}-label)"/>
      <rect x="72" y="108" width="96" height="82" rx="11" fill="none" stroke="rgba(76,15,34,0.16)"/>
      <text x="120" y="132" text-anchor="middle" class="art-word" font-size="7.6" fill="#3A0508">BITES &amp; SIPS</text>
      <line x1="92" y1="139" x2="148" y2="139" stroke="#B87A4B" stroke-width="1" opacity="0.7"/>
      <text x="120" y="153" text-anchor="middle" class="art-word" font-size="7" letter-spacing="1.8" fill="#5E4038">${word}</text>
      <g transform="translate(120 170)">
        <ellipse cx="-16" cy="0" rx="14" ry="9" transform="rotate(-18)" fill="#F6C445"/>
        <ellipse cx="-16" cy="0" rx="9" ry="5" transform="rotate(-18)" fill="#FBE08A"/>
        <ellipse cx="2" cy="3" rx="14" ry="9" transform="rotate(6)" fill="#F0B429"/>
        <ellipse cx="2" cy="3" rx="9" ry="5" transform="rotate(6)" fill="#FBE08A"/>
        <ellipse cx="18" cy="-2" rx="12" ry="8" transform="rotate(20)" fill="#E9A21B"/>
        <ellipse cx="18" cy="-2" rx="7" ry="4" transform="rotate(20)" fill="#FAD679"/>
      </g>
      <path d="M78 226h84v11c0 7-6 13-13 13H91c-7 0-13-6-13-13v-11Z" fill="rgba(76,15,34,0.14)"/>
      <circle cx="162" cy="78" r="14" fill="#FFFDF7" opacity="0.95"/>
      <path d="M162 70c1.5 6-2 10-9 11 1.5-6 5-10 9-11Z" fill="${color}"/>
    </svg>`;
  }

  function bottleArt(color, label) {
    const id = `bottle${++artId}`;
    const light = shadeHex(color, 0.26);
    const dark = shadeHex(color, -0.3);
    const word = esc(String(label || 'SOBOLO').toUpperCase().slice(0, 10));
    return `<svg class="product-art" viewBox="0 0 240 284" role="presentation" aria-hidden="true">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${light}"/>
          <stop offset="0.55" stop-color="${color}"/>
          <stop offset="1" stop-color="${dark}"/>
        </linearGradient>
      </defs>
      <ellipse cx="120" cy="270" rx="62" ry="8" fill="rgba(76,15,34,0.16)"/>
      <rect x="104" y="20" width="32" height="20" rx="5" fill="#3D2410"/>
      <rect x="101" y="35" width="38" height="9" rx="4" fill="#5B3A20"/>
      <path d="M110 44h20v26l25 26c5 6 8 13 8 20v104c0 11-9 20-20 20H97c-11 0-20-9-20-20V116c0-7 3-14 8-20l25-26V44Z" fill="rgba(255,253,247,0.42)" stroke="rgba(76,15,34,0.16)" stroke-width="2"/>
      <path d="M79 118c0-6 3-12 7-17l22-23h24l22 23c5 5 7 11 7 17v100c0 9-7 16-16 16H95c-9 0-16-7-16-16V118Z" fill="url(#${id})"/>
      <path d="M86 110c-3 6-4 12-4 18v96c0 5 2 9 5 12-6-2-9-7-9-13v-96c0-6 3-12 8-17Z" fill="#FFFDF7" opacity="0.4"/>
      <path d="M154 108c2 5 3 10 3 16v96c0 5-2 9-5 12 6-2 9-7 9-13v-96c0-6-3-12-7-17Z" fill="${dark}" opacity="0.22"/>
      <rect x="79" y="150" width="82" height="88" rx="8" fill="#FFF9EC"/>
      <rect x="79" y="150" width="82" height="88" rx="8" fill="none" stroke="rgba(76,15,34,0.14)"/>
      <text x="120" y="170" text-anchor="middle" class="art-word" font-size="7.4" fill="#3A0508">BITES &amp; SIPS</text>
      <line x1="94" y1="176" x2="146" y2="176" stroke="#B87A4B" stroke-width="1" opacity="0.7"/>
      <text x="120" y="190" text-anchor="middle" class="art-word" font-size="7.2" letter-spacing="1.5" fill="#5E4038">${word}</text>
      <g transform="translate(120 211)">
        <circle cx="0" cy="-8" r="5" fill="${color}" opacity="0.9"/>
        <circle cx="-8" cy="-2" r="5" fill="${color}" opacity="0.9"/>
        <circle cx="8" cy="-2" r="5" fill="${color}" opacity="0.9"/>
        <circle cx="-5" cy="7" r="5" fill="${color}" opacity="0.9"/>
        <circle cx="5" cy="7" r="5" fill="${color}" opacity="0.9"/>
        <circle cx="0" cy="0" r="3.2" fill="#F0B429"/>
      </g>
      <circle cx="94" cy="132" r="4" fill="#FFFDF7" opacity="0.4"/>
      <circle cx="104" cy="118" r="2.6" fill="#FFFDF7" opacity="0.35"/>
      <circle cx="146" cy="138" r="3" fill="#FFFDF7" opacity="0.3"/>
      <circle cx="150" cy="124" r="2" fill="#FFFDF7" opacity="0.3"/>
    </svg>`;
  }

  function artFor(kind, color, label) {
    return kind === 'bag' ? bagArt(color, label) : bottleArt(color, label);
  }

  function artLabelFor(product) {
    if (product.category === 'chips') return 'PLANTAIN';
    return product.name.split(/\s+/)[0].replace(/[^A-Za-z]/g, '').toUpperCase();
  }

  // Real product photo when the catalog has one (per size, then per product),
  // otherwise the drawn illustration.
  function photoFor(product, variant) {
    return (variant && variant.photo) || product.photo || '';
  }

  // Only the original combo flyers are shown whole on pink; photos the owner
  // uploads (/uploads/...) always fill the frame like every other product.
  const containsPhoto = (src, fit) => fit === 'contain' && !String(src).startsWith('/uploads/');

  function photoImg(src, alt, fit, eager) {
    const fitClass = containsPhoto(src, fit) ? ' product-photo--contain' : '';
    return `<img class="product-photo${fitClass}" src="${esc(src)}" alt="${esc(alt)}" width="800" height="720" decoding="async"${eager ? '' : ' loading="lazy"'}>`;
  }

  // All photos a card can flip through: the chosen size's photo first,
  // then the product's other photos (added on the admin page).
  function cardPhotos(product, variant) {
    const photos = product.photos && product.photos.length ? product.photos : [product.photo].filter(Boolean);
    // A size with its own photo replaces the main photo; extra photos follow.
    const list = variant && variant.photo ? [variant.photo, ...photos.slice(1)] : photos;
    return [...new Set(list.filter(Boolean))];
  }

  function galleryNav(product, photos, index = 0) {
    if (photos.length < 2) return '';
    const dots = photos
      .map((_, i) => `<span class="card-gallery-dot${i === index ? ' is-active' : ''}"></span>`)
      .join('');
    return `
      <button type="button" class="card-gallery-btn card-gallery-btn--prev" data-photo-step="-1" aria-label="Previous photo of ${esc(product.name)}">${icon('arrow-left')}</button>
      <button type="button" class="card-gallery-btn card-gallery-btn--next" data-photo-step="1" aria-label="Next photo of ${esc(product.name)}">${icon('arrow-right')}</button>
      <span class="card-gallery-dots" aria-hidden="true">${dots}</span>
      <span class="sr-only" data-photo-count aria-live="polite">Photo ${index + 1} of ${photos.length}</span>`;
  }

  function showCardPhoto(card, product, variant, index) {
    const photos = cardPhotos(product, variant);
    const art = $('.card-art', card);
    const img = $('.product-photo', card);
    const gallery = $('[data-gallery]', card);
    if (!art || !img || !photos.length) return;
    const next = ((index % photos.length) + photos.length) % photos.length;
    art.dataset.photoIndex = String(next);
    if (img.getAttribute('src') !== photos[next]) img.setAttribute('src', photos[next]);
    img.classList.toggle('product-photo--contain', containsPhoto(photos[next], product.photoFit));
    if (gallery) gallery.innerHTML = galleryNav(product, photos, next);
  }

  function productVisual(product, variant) {
    const src = photoFor(product, variant);
    if (src) return photoImg(src, product.name, product.photoFit);
    return artFor(product.art, product.color, artLabelFor(product));
  }

  /* ------------------------------------------------------------------
     State
     ------------------------------------------------------------------ */

  const state = {
    catalog: null,
    cart: readStore(STORAGE.cart, []) || [],
    zoneId: readStore(STORAGE.zone, '') || '',
    filter: 'all',
    query: '',
    sort: 'featured',
    choices: new Map(),
    catering: {
      packageId: 'celebration',
      guests: 80,
      eventDate: '',
      eventName: '',
    },
    checkoutStep: 1,
    idempotencyKey: uuid(),
    recentOrders: readStore(STORAGE.orders, []) || [],
    lastOrder: null,
    lastToken: '',
  };

  const els = {};

  /* ------------------------------------------------------------------
     Data helpers
     ------------------------------------------------------------------ */

  const catalogProducts = () => (state.catalog ? state.catalog.products : []);
  const getProduct = (id) => catalogProducts().find((product) => product.id === id);

  const getVariant = (productId, variantId) => {
    const product = getProduct(productId);
    return product ? product.variants.find((variant) => variant.id === variantId) : undefined;
  };

  const getPackage = (id) =>
    state.catalog ? state.catalog.catering.packages.find((pack) => pack.id === id) : undefined;

  const getZone = (id) =>
    state.catalog ? state.catalog.delivery.zones.find((zone) => zone.id === id) : undefined;

  function discountPercentFor(guests) {
    if (!state.catalog) return 0;
    return state.catalog.catering.discounts.reduce(
      (best, tier) => (guests >= tier.minGuests && tier.percent > best ? tier.percent : best),
      0
    );
  }

  function cateringQuote(pack, guests) {
    const percent = discountPercentFor(guests);
    const base = pack.pricePerGuest * guests;
    const discount = Math.round((base * percent) / 100);
    return { percent, base, discount, total: base - discount };
  }

  function choiceFor(product) {
    if (!state.choices.has(product.id)) {
      state.choices.set(product.id, { variantId: product.variants[0].id, qty: 1 });
    }
    return state.choices.get(product.id);
  }

  function cartLines() {
    const result = {
      lines: [],
      count: 0,
      subtotal: 0,
      discount: 0,
      itemsTotal: 0,
      deliveryFee: 0,
      total: 0,
      free: false,
      zone: null,
      threshold: 0,
    };
    if (!state.catalog) return result;

    for (const item of state.cart) {
      if (item.kind === 'catering') {
        const pack = getPackage(item.packageId);
        if (!pack) continue;
        const guests = Math.min(
          pack.maxGuests,
          Math.max(pack.minGuests, Number(item.guests) || pack.minGuests)
        );
        const quote = cateringQuote(pack, guests);
        result.lines.push({
          id: item.id,
          kind: 'catering',
          packageId: pack.id,
          name: pack.name,
          guests,
          eventDate: item.eventDate,
          eventName: item.eventName || '',
          unitPerGuest: pack.pricePerGuest,
          discountPercent: quote.percent,
          base: quote.base,
          discount: quote.discount,
          total: quote.total,
          quantity: 1,
          art: 'bottle',
          color: '#6E030D',
          label: 'EVENT',
        });
        result.count += 1;
        continue;
      }

      const product = getProduct(item.productId);
      const variant = getVariant(item.productId, item.variantId);
      if (!product || !variant) continue;
      const quantity = Math.max(1, Math.min(99, Number(item.quantity) || 1));
      result.lines.push({
        id: item.id,
        kind: 'product',
        productId: product.id,
        name: product.name,
        variantId: variant.id,
        variantLabel: variant.label,
        quantity,
        unitPrice: variant.price,
        base: variant.price * quantity,
        discount: 0,
        total: variant.price * quantity,
        art: product.art,
        color: product.color,
        label: artLabelFor(product),
        photo: photoFor(product, variant),
        photoFit: product.photoFit || '',
      });
      result.count += quantity;
    }

    result.subtotal = result.lines.reduce((sum, line) => sum + line.base, 0);
    result.discount = result.lines.reduce((sum, line) => sum + line.discount, 0);
    result.itemsTotal = result.subtotal - result.discount;

    result.zone = getZone(state.zoneId) || state.catalog.delivery.zones[0];
    result.threshold = state.catalog.delivery.freeThreshold;

    if (!result.lines.length) {
      result.deliveryFee = 0;
      result.total = 0;
      return result;
    }

    let fee = result.zone ? result.zone.fee : 0;
    result.free = fee > 0 && result.itemsTotal >= result.threshold;
    if (result.free) fee = 0;
    result.deliveryFee = fee;
    result.total = result.itemsTotal + fee;

    return result;
  }

  function lineMeta(line) {
    if (line.kind === 'catering') {
      const event = line.eventName ? ` · ${line.eventName}` : '';
      return `${line.guests} guests · ${formatDate(line.eventDate)}${event}`;
    }
    return `${line.variantLabel} × ${line.quantity}`;
  }

  /* ------------------------------------------------------------------
     Rendering: illustrations and catalog
     ------------------------------------------------------------------ */

  function renderArtSlots() {
    $$('[data-art]').forEach((slot) => {
      if (slot.dataset.artReady === 'true') return;
      slot.innerHTML = artFor(slot.dataset.art, slot.dataset.color, slot.dataset.label);
      slot.dataset.artReady = 'true';
    });
  }

  function renderSkeletons() {
    if (!els.productGrid) return;
    const card = `
      <div class="product-skeleton" aria-hidden="true">
        <div class="skeleton-art"></div>
        <div class="skeleton-body">
          <span class="skeleton-line skeleton-line--title"></span>
          <span class="skeleton-line"></span>
          <span class="skeleton-line skeleton-line--short"></span>
          <span class="skeleton-line skeleton-line--button"></span>
        </div>
      </div>`;
    els.productGrid.innerHTML = card.repeat(6);
  }

  function categoryLabel(id) {
    const category = state.catalog?.categories.find((entry) => entry.id === id);
    return category ? category.label : id;
  }

  function filteredProducts() {
    const query = state.query.trim().toLowerCase();
    let list = catalogProducts().filter((product) => {
      if (state.filter !== 'all' && product.category !== state.filter) return false;
      if (!query) return true;
      return (
        product.name.toLowerCase().includes(query) ||
        product.description.toLowerCase().includes(query) ||
        product.tags.some((tag) => tag.toLowerCase().includes(query)) ||
        categoryLabel(product.category).toLowerCase().includes(query)
      );
    });

    list = list.slice();
    if (state.sort === 'price-asc') {
      list.sort((a, b) => a.variants[0].price - b.variants[0].price);
    } else if (state.sort === 'price-desc') {
      list.sort((a, b) => b.variants[0].price - a.variants[0].price);
    } else if (state.sort === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    }
    return list;
  }

  function productCard(product) {
    const choice = choiceFor(product);
    const variant =
      product.variants.find((entry) => entry.id === choice.variantId) || product.variants[0];
    const badge = product.tags[0] || categoryLabel(product.category);
    const tint = hexToRgba(product.color, 0.14);

    const variantButtons = product.variants
      .map(
        (entry) => `
          <button
            type="button"
            class="variant${entry.id === variant.id ? ' is-active' : ''}"
            data-variant="${esc(entry.id)}"
            aria-pressed="${entry.id === variant.id}"
          >${esc(entry.label)}</button>`
      )
      .join('');

    return `
      <article class="product-card" data-product-id="${esc(product.id)}">
        <div class="card-art${photoFor(product, variant) ? ' card-art--photo' : ''}" style="--tint:${tint}">
          <span class="badge">${esc(badge)}</span>
          ${productVisual(product, variant)}
          ${photoFor(product, variant) ? '' : '<span class="card-art-brand">Bites &amp; Sips</span>'}
          <div class="card-gallery" data-gallery>${galleryNav(product, cardPhotos(product, variant))}</div>
        </div>
        <div class="card-body">
          <div class="card-head">
            <h3>${esc(product.name)}</h3>
            <span class="card-price" data-card-price>${money(variant.price)}</span>
          </div>
          <p class="card-desc">${esc(product.description)}</p>
          <div class="variant-group" role="group" aria-label="Choose a size for ${esc(product.name)}">
            ${variantButtons}
          </div>
          <div class="card-foot">
            <div class="qty" role="group" aria-label="Quantity for ${esc(product.name)}">
              <button type="button" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
              <span class="qty-value" data-qty-value>${choice.qty}</span>
              <button type="button" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
            <button type="button" class="btn-add" data-add-to-cart>
              ${icon('basket')} Add · <span data-add-total>${money(variant.price * choice.qty)}</span>
            </button>
          </div>
        </div>
      </article>`;
  }

  function refreshProductCard(card, product, resetPhoto = false) {
    const choice = choiceFor(product);
    const variant =
      product.variants.find((entry) => entry.id === choice.variantId) || product.variants[0];
    const priceEl = $('[data-card-price]', card);
    const qtyEl = $('[data-qty-value]', card);
    const totalEl = $('[data-add-total]', card);

    if (priceEl) priceEl.textContent = money(variant.price);
    if (resetPhoto) showCardPhoto(card, product, variant, 0);
    if (qtyEl) qtyEl.textContent = String(choice.qty);
    if (totalEl) totalEl.textContent = money(variant.price * choice.qty);
    $$('.variant', card).forEach((button) => {
      const active = button.dataset.variant === variant.id;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function renderProducts() {
    if (!els.productGrid || !state.catalog) return;
    const list = filteredProducts();

    els.productGrid.innerHTML = list.map(productCard).join('');
    if (els.catalogError) els.catalogError.hidden = true;

    if (els.catalogEmpty) els.catalogEmpty.hidden = list.length > 0;
    els.productGrid.hidden = list.length === 0;

    if (els.resultsMeta) {
      const total = catalogProducts().length;
      els.resultsMeta.textContent = list.length
        ? `Showing ${list.length} of ${total} treats`
        : 'No treats match these filters';
    }

    $$('.filter-tab').forEach((tab) => {
      const active = tab.dataset.category === state.filter;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
  }

  function packageCard(pack) {
    const selected = state.catering.packageId === pack.id;
    const includes = pack.includes
      .map((entry) => `<li>${icon('check')}<span>${esc(entry)}</span></li>`)
      .join('');

    return `
      <article class="package${selected ? ' is-selected' : ''}" data-package-card="${esc(pack.id)}">
        ${pack.featured ? '<span class="package-badge">Most booked</span>' : ''}
        <div>
          <h3>${esc(pack.name)}</h3>
          <p class="package-desc">${esc(pack.description)}</p>
        </div>
        <p class="package-price">
          <strong>${money(pack.pricePerGuest)}</strong>
          <span>per guest</span>
        </p>
        <p class="package-range">${icon('users')} ${pack.minGuests}–${pack.maxGuests} guests</p>
        <ul class="package-list">${includes}</ul>
        <button type="button" class="btn btn-ghost" data-select-package="${esc(pack.id)}">
          ${selected ? `${icon('check')} Selected` : 'Choose this package'}
        </button>
      </article>`;
  }

  function renderPackages() {
    if (!els.packageGrid || !state.catalog) return;
    const packs = state.catalog.catering.packages;
    if (!getPackage(state.catering.packageId)) {
      state.catering.packageId = packs.find((pack) => pack.featured)?.id || packs[0].id;
    }
    els.packageGrid.innerHTML = packs.map(packageCard).join('');
    els.cateringAdd.textContent = 'Book this event';
  }

  function updateChrome() {
    const summary = cartLines();
    const label = summary.count === 1 ? '1 item' : `${summary.count} items`;

    if (els.cartCount) els.cartCount.textContent = String(summary.count);
    if (els.cartCountLabel) els.cartCountLabel.textContent = label;
    if (els.mobileCount) els.mobileCount.textContent = String(summary.count);
    if (els.mobileTotal) els.mobileTotal.textContent = money(summary.total);

    const onStore =
      els.storeView && !els.storeView.hidden && !document.body.classList.contains('in-checkout');
    if (els.mobileBar) {
      els.mobileBar.hidden = !(summary.count > 0 && onStore);
    }
  }

  /* ------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------ */

  function toast(message, tone = 'success') {
    if (!els.toastRegion) return;
    const node = document.createElement('div');
    node.className = 'toast';
    node.innerHTML = `${icon(tone === 'error' ? 'alert' : 'check')}<span></span>`;
    $('span', node).textContent = message;
    els.toastRegion.appendChild(node);

    while (els.toastRegion.children.length > 3) {
      els.toastRegion.removeChild(els.toastRegion.firstElementChild);
    }

    const lifetime = prefersReducedMotion() ? 2200 : 3200;
    window.setTimeout(() => {
      node.classList.add('toast--leaving');
      window.setTimeout(() => node.remove(), 280);
    }, lifetime);
  }

  /* ------------------------------------------------------------------
     Delivery zones
     ------------------------------------------------------------------ */

  function zoneOptionsMarkup(selected) {
    return (state.catalog?.delivery.zones || [])
      .map(
        (zone) =>
          `<option value="${esc(zone.id)}"${zone.id === selected ? ' selected' : ''}>${esc(
            zone.label
          )}${zone.fee ? ` — ${money(zone.fee)}` : ' — free'}</option>`
      )
      .join('');
  }

  function fillZoneSelects() {
    if (!state.catalog) return;
    const zones = state.catalog.delivery.zones;
    if (!getZone(state.zoneId)) state.zoneId = zones[0].id;

    [els.cartZone, els.zoneId].forEach((select) => {
      if (!select) return;
      select.innerHTML = zoneOptionsMarkup(state.zoneId);
      select.value = state.zoneId;
    });
    writeStore(STORAGE.zone, state.zoneId);
  }

  function setZone(zoneId) {
    if (!getZone(zoneId)) return;
    state.zoneId = zoneId;
    writeStore(STORAGE.zone, zoneId);
    [els.cartZone, els.zoneId].forEach((select) => {
      if (select && select.value !== zoneId) select.value = zoneId;
    });
    if (state.catalog) {
      renderCart();
      if (els.checkoutView && !els.checkoutView.hidden) renderCheckoutSummary();
    }
  }

  /* ------------------------------------------------------------------
     Basket drawer
     ------------------------------------------------------------------ */

  function cartLineArt(line) {
    if (line.kind === 'catering') {
      return bottleArt('#6E030D', 'EVENT');
    }
    if (line.photo) return photoImg(line.photo, '', line.photoFit);
    return artFor(line.art, line.color, line.label);
  }

  function persistCart() {
    writeStore(STORAGE.cart, state.cart);
    renderCart();
  }

  function renderCart() {
    if (isPage('checkout')) syncCheckoutPage();
    if (!els.cartItems) return;
    const summary = cartLines();
    const empty = summary.lines.length === 0;

    if (els.cartEmpty) els.cartEmpty.hidden = !empty;
    if (els.cartFooter) els.cartFooter.hidden = empty;
    els.cartItems.hidden = empty;
    if (els.cartCheckout) els.cartCheckout.disabled = empty;

    els.cartItems.innerHTML = summary.lines
      .map((line) => {
        const controls =
          line.kind === 'product'
            ? `<div class="ci-qty" role="group" aria-label="Quantity for ${esc(line.name)}">
                 <button type="button" data-cart-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
                 <span>${line.quantity}</span>
                 <button type="button" data-cart-step="1" aria-label="Increase quantity">${icon('plus')}</button>
               </div>`
            : '';

        return `
          <div class="cart-item" data-line-id="${esc(line.id)}">
            <div class="ci-art" style="--tint:${hexToRgba(line.color, 0.13)}">${cartLineArt(line)}</div>
            <div class="ci-main">
              <p class="ci-name">${esc(line.name)}</p>
              <p class="ci-meta">${esc(lineMeta(line))}</p>
              <div class="ci-controls">
                ${controls}
                <button type="button" class="ci-remove" data-cart-remove>Remove</button>
              </div>
            </div>
            <div class="ci-price">${money(line.total)}</div>
          </div>`;
      })
      .join('');

    if (els.cartSubtotal) els.cartSubtotal.textContent = money(summary.subtotal);
    if (els.cartDelivery) {
      els.cartDelivery.textContent = summary.deliveryFee ? money(summary.deliveryFee) : 'Free';
    }
    if (els.cartTotal) els.cartTotal.textContent = money(summary.total);

    if (els.cartDiscountRow) els.cartDiscountRow.hidden = summary.discount <= 0;
    if (els.cartDiscount) els.cartDiscount.textContent = `− ${money(summary.discount)}`;

    if (els.freeDelivery) {
      const pickup = summary.zone && summary.zone.id === 'pickup';
      els.freeDelivery.hidden = pickup || empty;
      if (summary.zone) {
        const remaining = Math.max(0, summary.threshold - summary.itemsTotal);
        const percent = Math.min(100, (summary.itemsTotal / summary.threshold) * 100);
        els.freeDelivery.classList.toggle('is-unlocked', summary.free);
        if (els.freeText) {
          els.freeText.textContent = summary.free
            ? 'Free delivery unlocked'
            : `Add ${money(remaining)} more for free delivery`;
        }
        if (els.freeAmount) els.freeAmount.textContent = summary.free ? 'Free' : '';
        if (els.freeFill) els.freeFill.style.width = `${summary.free ? 100 : percent}%`;
      }
    }

    [els.cartZone, els.zoneId].forEach((select) => {
      if (select && state.zoneId && select.value !== state.zoneId) select.value = state.zoneId;
    });

    updateChrome();
  }

  const lastCartFocus = { element: null };

  function openCart() {
    if (!els.cartLayer) return;
    renderCart();
    lastCartFocus.element = document.activeElement;
    els.cartLayer.classList.add('is-open');
    els.cartLayer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    els.cartDrawer?.focus({ preventScroll: true });
    document.addEventListener('keydown', onCartKeydown);
  }

  function closeCart() {
    if (!els.cartLayer || !els.cartLayer.classList.contains('is-open')) return;
    els.cartLayer.classList.remove('is-open');
    els.cartLayer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onCartKeydown);
    if (lastCartFocus.element && typeof lastCartFocus.element.focus === 'function') {
      lastCartFocus.element.focus({ preventScroll: true });
    }
    lastCartFocus.element = null;
  }

  function onCartKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCart();
      return;
    }
    if (event.key !== 'Tab' || !els.cartDrawer) return;

    const focusable = $$(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      els.cartDrawer
    ).filter((node) => node.offsetParent !== null);

    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function changeCartQuantity(lineId, delta) {
    const item = state.cart.find((entry) => entry.id === lineId);
    if (!item || item.kind !== 'product') return;
    const next = Math.max(0, Math.min(99, (Number(item.quantity) || 1) + delta));
    if (next === 0) {
      state.cart = state.cart.filter((entry) => entry.id !== lineId);
    } else {
      item.quantity = next;
    }
    persistCart();
  }

  function removeCartLine(lineId) {
    const item = state.cart.find((entry) => entry.id === lineId);
    state.cart = state.cart.filter((entry) => entry.id !== lineId);
    persistCart();
    if (item) toast(`${item.kind === 'catering' ? 'Catering package' : 'Item'} removed.`);
  }

  function addProductToCart(productId) {
    const product = getProduct(productId);
    if (!product) return;
    const choice = choiceFor(product);
    const variant = getVariant(productId, choice.variantId) || product.variants[0];
    const lineId = `p-${productId}-${variant.id}`;
    const quantity = Math.max(1, Math.min(99, choice.qty));

    const existing = state.cart.find((entry) => entry.id === lineId);
    if (existing) {
      existing.quantity = Math.min(99, (Number(existing.quantity) || 1) + quantity);
    } else {
      state.cart.push({
        id: lineId,
        kind: 'product',
        productId,
        variantId: variant.id,
        quantity,
      });
    }

    choice.qty = 1;
    persistCart();
    toast(`${quantity} × ${product.name} (${variant.label}) added.`);
  }

  function addCateringToCart() {
    const pack = getPackage(state.catering.packageId);
    if (!pack || !state.catalog) return;

    const leadDays = state.catalog.catering.leadDays;
    const earliest = isoDateLocal(addDaysLocal(new Date(), leadDays));
    const latest = isoDateLocal(addDaysLocal(new Date(), 730));
    const eventDate = state.catering.eventDate;

    if (!eventDate || !isValidIsoDate(eventDate)) {
      els.eventDate?.setAttribute('aria-invalid', 'true');
      toast('Choose the date of your event.', 'error');
      els.eventDate?.focus();
      return;
    }
    if (eventDate < earliest) {
      els.eventDate?.setAttribute('aria-invalid', 'true');
      toast(`We need at least ${leadDays} days' notice for catering.`, 'error');
      els.eventDate?.focus();
      return;
    }
    if (eventDate > latest) {
      els.eventDate?.setAttribute('aria-invalid', 'true');
      toast('Please choose an event date within the next two years.', 'error');
      els.eventDate?.focus();
      return;
    }
    els.eventDate?.removeAttribute('aria-invalid');

    state.cart.push({
      id: `c-${uuid()}`,
      kind: 'catering',
      packageId: pack.id,
      guests: state.catering.guests,
      eventDate,
      eventName: state.catering.eventName.trim().slice(0, 100),
    });

    persistCart();
    // Straight on to contact details, venue and payment.
    window.location.href = '/checkout';
  }

  /* ------------------------------------------------------------------
     Catering builder
     ------------------------------------------------------------------ */

  function choosePackage(packageId, scroll = true) {
    if (!getPackage(packageId)) return;
    state.catering.packageId = packageId;
    const pack = getPackage(packageId);
    state.catering.guests = Math.min(
      pack.maxGuests,
      Math.max(pack.minGuests, Number(state.catering.guests) || pack.minGuests)
    );
    renderPackages();
    updateBuilder(true);
    if (scroll) {
      els.cateringBuilder?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
    }
  }

  function updateBuilder(syncInputs = false) {
    if (!state.catalog || !els.builderTitle) return;
    const pack = getPackage(state.catering.packageId);
    if (!pack) return;

    const guests = Math.min(
      pack.maxGuests,
      Math.max(pack.minGuests, Number(state.catering.guests) || pack.minGuests)
    );
    state.catering.guests = guests;
    const quote = cateringQuote(pack, guests);
    const earliest = isoDateLocal(addDaysLocal(new Date(), state.catalog.catering.leadDays));
    const latest = isoDateLocal(addDaysLocal(new Date(), 730));

    els.builderTitle.textContent = pack.name;
    if (els.builderSub) els.builderSub.textContent = pack.description;
    if (els.guestHint) els.guestHint.textContent = `${pack.minGuests}–${pack.maxGuests} guests`;
    if (els.quotePackage) els.quotePackage.textContent = pack.name;
    if (els.quotePerGuest) els.quotePerGuest.textContent = money(pack.pricePerGuest);
    if (els.quoteGuests) els.quoteGuests.textContent = `${guests} guests`;
    if (els.quoteBase) els.quoteBase.textContent = money(quote.base);
    if (els.quoteTotal) els.quoteTotal.textContent = money(quote.total);
    if (els.quoteDiscount) els.quoteDiscount.textContent = `− ${money(quote.discount)}`;
    if (els.quoteDiscountLabel) {
      els.quoteDiscountLabel.textContent = `Big group discount (${quote.percent}%)`;
    }
    if (els.quoteDiscountRow) els.quoteDiscountRow.hidden = quote.percent === 0;

    [els.guestRange, els.guestCount].forEach((input) => {
      if (!input) return;
      input.min = String(pack.minGuests);
      input.max = String(pack.maxGuests);
    });

    if (syncInputs) {
      if (els.guestRange) els.guestRange.value = String(guests);
      if (els.guestCount) els.guestCount.value = String(guests);
    } else if (els.guestRange) {
      els.guestRange.value = String(guests);
    }

    if (els.eventDate) {
      els.eventDate.min = earliest;
      els.eventDate.max = latest;
    }
    if (els.leadNote) {
      els.leadNote.textContent = `Book at least ${state.catalog.catering.leadDays} days before the event. We call you to confirm.`;
    }

    $$('.package').forEach((card) => {
      card.classList.toggle('is-selected', card.dataset.packageCard === pack.id);
    });

    $$('[data-select-package]').forEach((button) => {
      const selected = button.dataset.selectPackage === pack.id;
      button.innerHTML = selected ? `${icon('check')} Selected` : 'Choose this package';
    });
  }

  /* ------------------------------------------------------------------
     Checkout: validation and rendering
     ------------------------------------------------------------------ */

  const STEP_ONE_FIELDS = [
    'firstName',
    'lastName',
    'email',
    'phone',
    'zoneId',
    'address',
    'city',
    'landmark',
    'preferredDate',
    'notes',
  ];
  const STEP_TWO_FIELDS = ['paymentMethod', 'cardName', 'cardNumber', 'cardExpiry', 'cardCvc'];
  const STEP_THREE_FIELDS = ['acceptTerms'];

  const SERVER_FIELD_MAP = {
    'customer.firstName': 'firstName',
    'customer.lastName': 'lastName',
    'customer.email': 'email',
    'customer.phone': 'phone',
    'delivery.zoneId': 'zoneId',
    'delivery.address': 'address',
    'delivery.city': 'city',
    'delivery.landmark': 'landmark',
    'delivery.notes': 'notes',
    'delivery.preferredDate': 'preferredDate',
    'payment.method': 'paymentMethod',
    'payment.card.name': 'cardName',
    'payment.card.number': 'cardNumber',
    'payment.card.expiry': 'cardExpiry',
    'payment.card.cvc': 'cardCvc',
    acceptTerms: 'acceptTerms',
  };

  function valueOf(id) {
    const input = document.getElementById(id);
    return input ? String(input.value || '').trim() : '';
  }

  function setFieldError(name, message) {
    const error = document.querySelector(`[data-error-for="${name}"]`);
    if (error) error.textContent = message || '';

    if (name === 'paymentMethod') {
      $$('input[name="paymentMethod"]').forEach((radio) => {
        if (message) radio.setAttribute('aria-invalid', 'true');
        else radio.removeAttribute('aria-invalid');
      });
      return;
    }

    const input = document.getElementById(name);
    if (!input) return;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function clearFieldError(name) {
    setFieldError(name, '');
  }

  function clearAllErrors() {
    $$('[data-error-for]').forEach((node) => {
      node.textContent = '';
    });
    $$('[aria-invalid="true"]', els.checkoutForm).forEach((node) => {
      node.removeAttribute('aria-invalid');
    });
    if (els.checkoutAlert) {
      els.checkoutAlert.hidden = true;
      els.checkoutAlert.textContent = '';
    }
  }

  function clearStepErrors(step) {
    const names =
      step === 1 ? STEP_ONE_FIELDS : step === 2 ? STEP_TWO_FIELDS : STEP_THREE_FIELDS;
    names.forEach(clearFieldError);
  }

  function focusFirstInvalid() {
    const invalid =
      els.checkoutForm?.querySelector('[aria-invalid="true"]') ||
      document.querySelector('[data-error-for]:not(:empty)');
    if (!invalid) return;
    invalid.focus({ preventScroll: true });
    invalid.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center',
    });
  }

  function showCheckoutAlert(message) {
    if (!els.checkoutAlert) return;
    els.checkoutAlert.textContent = message || '';
    els.checkoutAlert.hidden = !message;
  }

  function validateStepOne() {
    clearStepErrors(1);
    let valid = true;
    const set = (name, message) => {
      setFieldError(name, message);
      valid = false;
    };

    const firstName = valueOf('firstName');
    const lastName = valueOf('lastName');
    const email = valueOf('email');
    const phone = normalizePhone(valueOf('phone'));
    const address = valueOf('address');
    const city = valueOf('city');
    const landmark = valueOf('landmark');
    const notes = valueOf('notes');
    const preferredDate = valueOf('preferredDate');

    if (!firstName) set('firstName', 'Enter your first name.');
    else if (!NAME_RE.test(firstName)) set('firstName', 'Use letters only for your name.');

    if (!lastName) set('lastName', 'Enter your last name.');
    else if (!NAME_RE.test(lastName)) set('lastName', 'Use letters only for your name.');

    if (!EMAIL_RE.test(email)) set('email', 'Enter a valid email address.');
    if (!/^0\d{9}$/.test(phone)) {
      set('phone', 'Enter a valid phone number, e.g. 024 123 4567.');
    }
    if (!getZone(valueOf('zoneId'))) set('zoneId', 'Choose a delivery area.');
    if (address.length < 5) set('address', 'Enter your street address and house number.');
    if (city.length < 2) set('city', 'Enter your area or city.');
    if (landmark.length > 120) set('landmark', 'Keep the landmark under 120 characters.');
    if (notes.length > 300) set('notes', 'Keep notes under 300 characters.');

    if (preferredDate) {
      const today = isoDateLocal(new Date());
      const latest = isoDateLocal(addDaysLocal(new Date(), 120));
      if (!isValidIsoDate(preferredDate)) {
        set('preferredDate', 'Choose a valid delivery date.');
      } else if (preferredDate < today) {
        set('preferredDate', 'Delivery date cannot be in the past.');
      } else if (preferredDate > latest) {
        set('preferredDate', 'Please choose a date within 120 days.');
      }
    }

    return valid;
  }

  function selectedPaymentMethod() {
    const checked = els.checkoutForm?.querySelector('input[name="paymentMethod"]:checked');
    return checked ? checked.value : '';
  }

  function validateStepTwo() {
    clearStepErrors(2);
    let valid = true;
    const set = (name, message) => {
      setFieldError(name, message);
      valid = false;
    };

    const method = selectedPaymentMethod();
    if (method !== 'card' && method !== 'delivery') {
      set('paymentMethod', 'Choose how you would like to pay.');
      return false;
    }

    if (method === 'card') {
      const cardName = valueOf('cardName');
      const digits = valueOf('cardNumber').replace(/\D/g, '');
      const expiry = valueOf('cardExpiry');
      const cvc = valueOf('cardCvc').replace(/\D/g, '');

      if (cardName.length < 2) set('cardName', 'Enter the name shown on the card.');
      if (!/^\d{12,19}$/.test(digits) || !luhnCheck(digits)) {
        set('cardNumber', 'Enter a valid card number.');
      }
      if (!expiryIsValid(expiry)) set('cardExpiry', 'Use a future expiry in MM/YY format.');
      if (!/^\d{3,4}$/.test(cvc)) {
        set('cardCvc', 'Enter the 3 or 4 digit security code.');
      }
    }

    return valid;
  }

  function validateStepThree() {
    clearStepErrors(3);
    if (!els.acceptTerms || !els.acceptTerms.checked) {
      setFieldError('acceptTerms', 'Please accept the delivery and returns policy.');
      return false;
    }
    return true;
  }

  function validateStep(step) {
    if (step === 1) return validateStepOne();
    if (step === 2) return validateStepTwo();
    return validateStepThree();
  }

  function setStep(step, focus = true) {
    const next = Math.min(3, Math.max(1, step));
    state.checkoutStep = next;

    $$('.step-panel', els.checkoutView).forEach((panel) => {
      panel.hidden = Number(panel.dataset.step) !== next;
    });
    $$('.steps .step').forEach((item) => {
      const number = Number(item.dataset.step);
      item.classList.toggle('is-current', number === next);
      item.classList.toggle('is-done', number < next);
    });

    showCheckoutAlert('');
    if (next === 3) renderReview();
    if (next === 1) renderCheckoutSummary();

    if (focus) {
      const heading = document.getElementById(`checkout-step-${next}`);
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    }
  }

  function openCheckout() {
    const summary = cartLines();
    if (!summary.lines.length) {
      toast('Your basket is empty — add a treat first.', 'error');
      return;
    }
    if (!els.checkoutView) {
      window.location.href = '/checkout';
      return;
    }
    closeCart();
    showView('checkout');
    renderCheckoutSummary();
    setStep(1, false);
    renderReview();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderCheckoutSummary() {
    const summary = cartLines();
    if (els.summaryCount) {
      els.summaryCount.textContent = summary.count === 1 ? '1 item' : `${summary.count} items`;
    }

    if (els.summaryItems) {
      els.summaryItems.innerHTML = summary.lines
        .map(
          (line) => `
          <div class="summary-item">
            <div class="summary-art" style="--tint:${hexToRgba(line.color, 0.13)}">${cartLineArt(
            line
          )}</div>
            <div>
              <div class="summary-name">${esc(line.name)}</div>
              <div class="summary-meta">${esc(lineMeta(line))}</div>
            </div>
            <div class="summary-price">${money(line.total)}</div>
          </div>`
        )
        .join('');
    }

    if (els.summarySubtotal) els.summarySubtotal.textContent = money(summary.subtotal);
    if (els.summaryDelivery) {
      els.summaryDelivery.textContent = summary.deliveryFee ? money(summary.deliveryFee) : 'Free';
    }
    if (els.summaryTotal) els.summaryTotal.textContent = money(summary.total);
    if (els.summaryDiscountRow) els.summaryDiscountRow.hidden = summary.discount <= 0;
    if (els.summaryDiscount) els.summaryDiscount.textContent = `− ${money(summary.discount)}`;

    if (els.summaryDeliveryNote && summary.zone) {
      if (summary.zone.id === 'pickup') {
        els.summaryDeliveryNote.textContent =
          'Pick up from our kitchen in Tema Community 22 — we will email when it is ready.';
      } else if (summary.free) {
        els.summaryDeliveryNote.textContent = `${summary.zone.eta}. Delivery is free on this order.`;
      } else {
        els.summaryDeliveryNote.textContent = `${summary.zone.eta}. Delivery to ${summary.zone.label}.`;
      }
    }
  }

  function renderReview() {
    if (!els.reviewContact) return;
    const firstName = valueOf('firstName');
    const lastName = valueOf('lastName');
    const email = valueOf('email');
    const phone = valueOf('phone');
    const zone = getZone(valueOf('zoneId'));
    const address = valueOf('address');
    const city = valueOf('city');
    const landmark = valueOf('landmark');
    const preferredDate = valueOf('preferredDate');
    const notes = valueOf('notes');
    const method = selectedPaymentMethod();

    els.reviewContact.innerHTML = `
      <div>${esc(`${firstName} ${lastName}`.trim() || 'Not provided')}</div>
      <div class="review-muted">${esc(email || 'No email')} · ${esc(phone || 'No phone')}</div>`;

    const deliveryBits = [];
    if (zone) deliveryBits.push(zone.label);
    if (address) deliveryBits.push(address);
    if (city) deliveryBits.push(city);
    if (landmark) deliveryBits.push(`Near ${landmark}`);

    els.reviewDelivery.innerHTML = `
      <div>${esc(deliveryBits.join(', ') || 'Not provided')}</div>
      <div class="review-muted">${
        preferredDate ? `Preferred date: ${esc(formatDate(preferredDate))}` : 'Standard delivery'
      }${notes ? ` · ${esc(notes)}` : ''}</div>`;

    let paymentLine = 'Pay on delivery';
    let paymentNote = 'Cash or mobile money when your rider arrives.';
    if (method === 'card') {
      const digits = valueOf('cardNumber').replace(/\D/g, '');
      paymentLine = `${cardBrand(digits)} ending ${digits.slice(-4) || '••••'}`;
      paymentNote = 'Demo card payment. Card details are not stored.';
    }
    els.reviewPayment.innerHTML = `
      <div>${esc(paymentLine)}</div>
      <div class="review-muted">${esc(paymentNote)}</div>`;
  }

  function currentPayload() {
    const method = selectedPaymentMethod();
    const payment =
      method === 'card'
        ? {
            method: 'card',
            card: {
              name: valueOf('cardName'),
              number: valueOf('cardNumber').replace(/\D/g, ''),
              expiry: valueOf('cardExpiry'),
              cvc: valueOf('cardCvc').replace(/\D/g, ''),
            },
          }
        : { method };

    return {
      items: state.cart.map((item) =>
        item.kind === 'catering'
          ? {
              kind: 'catering',
              packageId: item.packageId,
              guests: Number(item.guests),
              eventDate: item.eventDate,
              eventName: item.eventName || '',
            }
          : {
              kind: 'product',
              productId: item.productId,
              variantId: item.variantId,
              quantity: Number(item.quantity),
            }
      ),
      customer: {
        firstName: valueOf('firstName'),
        lastName: valueOf('lastName'),
        email: valueOf('email'),
        phone: normalizePhone(valueOf('phone')),
      },
      delivery: {
        zoneId: valueOf('zoneId') || state.zoneId,
        address: valueOf('address'),
        city: valueOf('city'),
        landmark: valueOf('landmark'),
        notes: valueOf('notes'),
        preferredDate: valueOf('preferredDate'),
      },
      payment,
      acceptTerms: Boolean(els.acceptTerms?.checked),
      idempotencyKey: state.idempotencyKey,
    };
  }

  function firstStepForServerField(key) {
    if (key.startsWith('customer.') || key.startsWith('delivery.') || key.startsWith('items')) {
      return 1;
    }
    if (key.startsWith('payment.')) return 2;
    if (key === 'acceptTerms') return 3;
    return 1;
  }

  function applyServerErrors(fields) {
    let firstStep = 1;
    let found = false;

    Object.entries(fields || {}).forEach(([key, message]) => {
      const name = SERVER_FIELD_MAP[key];
      const step = firstStepForServerField(key);
      if (!found || step < firstStep) {
        firstStep = step;
        found = true;
      }
      if (name) {
        setFieldError(name, typeof message === 'string' ? message : 'Please check this field.');
      }
    });

    return firstStep;
  }

  function setOrderButtonBusy(busy) {
    if (!els.placeOrder) return;
    els.placeOrder.disabled = busy;
    els.placeOrder.setAttribute('aria-busy', String(busy));
    if (els.placeOrderLabel) {
      els.placeOrderLabel.textContent = busy ? 'Placing order…' : 'Place order';
    }
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (!state.cart.length) {
      showCheckoutAlert('Your basket is empty. Add a treat before checking out.');
      return;
    }

    if (state.checkoutStep !== 3) {
      if (validateStep(state.checkoutStep)) {
        setStep(state.checkoutStep + 1);
      } else {
        showCheckoutAlert('Please check the highlighted fields and try again.');
        focusFirstInvalid();
      }
      return;
    }

    const stepOne = validateStepOne();
    const stepTwo = validateStepTwo();
    const stepThree = validateStepThree();

    if (!stepOne || !stepTwo || !stepThree) {
      const firstBad = !stepOne ? 1 : !stepTwo ? 2 : 3;
      setStep(firstBad, false);
      showCheckoutAlert('Please check the highlighted fields and try again.');
      focusFirstInvalid();
      return;
    }

    showCheckoutAlert('');
    setOrderButtonBusy(true);

    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(currentPayload()),
      });
      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (!response.ok) {
        if (response.status === 400 && data.fields) {
          const firstStep = applyServerErrors(data.fields);
          setStep(firstStep, false);
          showCheckoutAlert(
            typeof data.message === 'string'
              ? data.message
              : 'Please check the highlighted fields and try again.'
          );
          focusFirstInvalid();
        } else if (response.status === 429) {
          showCheckoutAlert('Too many attempts. Please wait a moment, then try again.');
        } else {
          showCheckoutAlert(
            typeof data.message === 'string'
              ? data.message
              : 'We could not place your order. Please try again.'
          );
        }
        return;
      }

      if (!data.order) throw new Error('Missing order in response');
      completeOrder(data.order, data.token || '');
    } catch {
      showCheckoutAlert('We could not reach the kitchen. Check your connection and try again.');
    } finally {
      setOrderButtonBusy(false);
    }
  }

  function recentOrderEntry(order) {
    return {
      number: order.number,
      email: order.customer.email,
      name: `${order.customer.firstName} ${order.customer.lastName}`.trim(),
      total: order.totals.total,
      createdAt: order.createdAt,
    };
  }

  function rememberOrder(order) {
    const entry = recentOrderEntry(order);
    state.recentOrders = [
      entry,
      ...state.recentOrders.filter((saved) => saved.number !== entry.number),
    ].slice(0, 8);
    writeStore(STORAGE.orders, state.recentOrders);
  }

  function completeOrder(order, token) {
    state.lastOrder = order;
    state.lastToken = token;
    rememberOrder(order);

    state.cart = [];
    writeStore(STORAGE.cart, state.cart);
    state.idempotencyKey = uuid();

    renderConfirmation(order);
    clearAllErrors();
    els.checkoutForm.reset();
    fillZoneSelects();
    updatePaymentUI();
    state.catering.eventDate = '';
    if (els.eventDate) els.eventDate.value = '';
    renderCart();
    renderCheckoutSummary();
    setStep(1, false);
    showView('confirmation');
    toast(`Order ${order.number} confirmed.`);
  }

  function renderConfirmation(order) {
    if (els.confirmName) els.confirmName.textContent = order.customer.firstName;
    if (els.confirmNumber) els.confirmNumber.textContent = order.number;

    if (els.confirmDelivery) {
      const bits = [
        order.delivery.address,
        order.delivery.city,
        order.delivery.landmark ? `near ${order.delivery.landmark}` : '',
      ].filter(Boolean);
      els.confirmDelivery.textContent = `${bits.join(', ')} · ${order.delivery.zoneLabel}`;
    }

    if (els.confirmPayment) {
      const paid = order.payment.method === 'card';
      els.confirmPayment.textContent = paid
        ? `${order.payment.brand || 'Card'} ending ${order.payment.last4 || '••••'} · paid (demo)`
        : 'Pay on delivery · cash or mobile money';
    }

    if (els.confirmTiming) {
      if (order.delivery.preferredDate) {
        els.confirmTiming.textContent = `Preferred ${formatDate(
          order.delivery.preferredDate,
          true
        )} · ${order.delivery.estimate}`;
      } else {
        els.confirmTiming.textContent = `${order.delivery.estimate} · placed ${formatDate(
          order.createdAt.slice(0, 10)
        )}`;
      }
    }

    if (els.confirmItems) {
      els.confirmItems.innerHTML = order.items
        .map((item) => {
          const meta =
            item.kind === 'catering'
              ? `${item.guests} guests · ${formatDate(item.eventDate)}${
                  item.eventName ? ` · ${item.eventName}` : ''
                }`
              : `${item.variantLabel} × ${item.quantity}`;
          return `
            <div class="confirm-item">
              <div>
                <div class="confirm-item-name">${esc(item.name)}</div>
                <div class="confirm-item-meta">${esc(meta)}</div>
              </div>
              <div class="confirm-item-price">${money(item.total)}</div>
            </div>`;
        })
        .join('');
    }

    if (els.confirmTotals) {
      const rows = [
        ['Subtotal', money(order.totals.subtotal)],
        ...(order.totals.discount
          ? [['Catering saving', `− ${money(order.totals.discount)}`]]
          : []),
        ['Delivery', order.totals.deliveryFee ? money(order.totals.deliveryFee) : 'Free'],
        ['Total', money(order.totals.total)],
      ];
      els.confirmTotals.innerHTML = rows
        .map(
          ([label, value], index) =>
            `<div${index === rows.length - 1 ? ' class="totals-grand"' : ''}><dt>${esc(
              label
            )}</dt><dd>${esc(value)}</dd></div>`
        )
        .join('');
    }
  }

  /* ------------------------------------------------------------------
     Views, payment UI and order lookup
     ------------------------------------------------------------------ */

  function showView(view, options = {}) {
    const { scroll = true } = options;
    if (els.storeView) els.storeView.hidden = view !== 'store';
    if (els.checkoutView) els.checkoutView.hidden = view !== 'checkout';
    if (els.confirmationView) els.confirmationView.hidden = view !== 'confirmation';
    document.body.classList.toggle('in-checkout', view !== 'store');

    if (view !== 'store') {
      closeCart();
      closeMobileMenu();
    }
    updateChrome();
    if (scroll) window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function updatePaymentUI() {
    const method = selectedPaymentMethod();
    if (els.cardFields) els.cardFields.hidden = method !== 'card';
    if (els.deliveryPaymentNote) els.deliveryPaymentNote.hidden = method !== 'delivery';
    $$('.pay-option').forEach((option) => {
      option.classList.toggle('is-selected', option.dataset.payOption === method);
    });
  }

  function fillTestCard() {
    const now = new Date();
    const expiry = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(
      (now.getFullYear() + 5) % 100
    ).padStart(2, '0')}`;
    if (els.cardName) els.cardName.value = 'Demo Customer';
    if (els.cardNumber) els.cardNumber.value = '4242 4242 4242 4242';
    if (els.cardExpiry) els.cardExpiry.value = expiry;
    if (els.cardCvc) els.cardCvc.value = '123';
    ['cardName', 'cardNumber', 'cardExpiry', 'cardCvc'].forEach(clearFieldError);
    els.cardNumber?.focus();
    toast('Test card filled in. No real charge will be made.');
  }

  function closeMobileMenu() {
    if (!els.mobileMenu || els.mobileMenu.hidden) return;
    els.mobileMenu.hidden = true;
    els.menuToggle?.setAttribute('aria-expanded', 'false');
    els.menuToggle?.setAttribute('aria-label', 'Open menu');
  }

  function toggleMobileMenu() {
    if (!els.mobileMenu) return;
    const open = els.mobileMenu.hidden;
    els.mobileMenu.hidden = !open;
    els.menuToggle?.setAttribute('aria-expanded', String(open));
    els.menuToggle?.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  function openTrack(prefillNumber) {
    if (!els.trackDialog) return;
    let number = typeof prefillNumber === 'string' ? prefillNumber : '';
    let email = '';

    if (!number && state.lastOrder) {
      number = state.lastOrder.number;
      email = state.lastOrder.customer.email;
    } else if (!number && state.recentOrders[0]) {
      number = state.recentOrders[0].number;
      email = state.recentOrders[0].email;
    }

    if (number && els.trackOrder) els.trackOrder.value = number;
    if (email && els.trackEmail) els.trackEmail.value = email;
    if (els.trackResult) els.trackResult.innerHTML = '';

    // Orders placed from this browser load automatically; the lookup form
    // is only needed for orders placed somewhere else.
    const hasSaved = state.recentOrders.length > 0 && typeof prefillNumber !== 'string';
    showTrackForm(!hasSaved);
    if (hasSaved) loadMyOrders();

    if (!els.trackDialog.open) {
      if (typeof els.trackDialog.showModal === 'function') els.trackDialog.showModal();
      else els.trackDialog.setAttribute('open', '');
    }

    window.setTimeout(() => {
      if (els.trackForm?.hidden) return;
      if (!els.trackOrder?.value) els.trackOrder?.focus();
      else if (!els.trackEmail?.value) els.trackEmail?.focus();
      else els.trackSubmit?.focus();
    }, 40);
    closeMobileMenu();
  }

  function showTrackForm(visible) {
    if (els.trackForm) els.trackForm.hidden = !visible;
    if (els.trackList) els.trackList.hidden = visible;
    if (els.trackOther) els.trackOther.hidden = visible;
    if (els.trackSub) {
      els.trackSub.textContent = visible
        ? 'Enter the order number and the email used at checkout.'
        : 'Every order placed from this device, with its latest status.';
    }
  }

  function savedOrderCard(entry) {
    return `
      <div class="track-card track-card--muted">
        <h3>${esc(entry.number)}</h3>
        <p>${esc(entry.name || '')}${entry.name ? ' · ' : ''}${money(entry.total || 0)}</p>
        <p>Status unavailable right now. Please try again shortly.</p>
      </div>`;
  }

  let trackLoad = 0;

  async function loadMyOrders() {
    if (!els.trackList) return;
    const run = ++trackLoad;
    const saved = state.recentOrders.slice(0, 8);
    els.trackList.innerHTML = '<p class="track-loading">Loading your orders…</p>';

    const results = await Promise.all(
      saved.map(async (entry) => {
        try {
          const response = await fetch(
            `/api/orders/${encodeURIComponent(entry.number)}?email=${encodeURIComponent(entry.email)}`,
            { headers: { Accept: 'application/json' } }
          );
          const data = response.ok ? await response.json() : null;
          return data && data.order ? { entry, order: data.order } : { entry };
        } catch {
          return { entry };
        }
      })
    );

    if (run !== trackLoad) return;
    els.trackList.innerHTML = results
      .map((result) => (result.order ? trackCard(result.order) : savedOrderCard(result.entry)))
      .join('');
  }

  function closeTrack() {
    if (!els.trackDialog) return;
    if (typeof els.trackDialog.close === 'function' && els.trackDialog.open) {
      els.trackDialog.close();
    } else {
      els.trackDialog.removeAttribute('open');
    }
  }

  const ORDER_STATUS_LABELS = {
    confirmed: 'Order received',
    preparing: 'Being prepared',
    out_for_delivery: 'Out for delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
  };

  function trackCard(order) {
    const count = order.items.reduce(
      (sum, item) => sum + (item.kind === 'catering' ? 1 : Number(item.quantity) || 0),
      0
    );
    const payment =
      order.paymentStatus === 'paid'
        ? 'Paid'
        : order.payment.method === 'card'
          ? `${order.payment.brand || 'Card'} ending ${order.payment.last4 || '••••'}`
          : 'Pay on delivery';
    const statusLabel = ORDER_STATUS_LABELS[order.status] || order.status;

    return `
      <div class="track-card" tabindex="-1">
        <h3>${esc(order.number)}</h3>
        <p>${esc(`${order.customer.firstName} ${order.customer.lastName}`.trim())} · ${esc(
          order.customer.email
        )}</p>
        <span class="track-status track-status--${esc(order.status)}">${icon(order.status === 'cancelled' ? 'x' : 'check')} ${esc(statusLabel)}</span>
        <p>${count} ${count === 1 ? 'item' : 'items'} · ${money(order.totals.total)} · ${esc(
          payment
        )}</p>
        <p>${esc(order.delivery.estimate)} to ${esc(order.delivery.zoneLabel)}</p>
        <p>Placed ${esc(formatDate(order.createdAt.slice(0, 10)))}</p>
      </div>`;
  }

  async function submitTrack(event) {
    event.preventDefault();
    const number = valueOf('track-order').toUpperCase();
    const email = valueOf('track-email');

    if (!/^BSN-[A-Z2-9]{8}$/.test(number) || !EMAIL_RE.test(email)) {
      if (els.trackResult) {
        els.trackResult.innerHTML =
          '<div class="track-error">Enter a valid order number (BSN-XXXXXXXX) and email.</div>';
      }
      return;
    }

    if (els.trackSubmit) {
      els.trackSubmit.disabled = true;
      els.trackSubmit.textContent = 'Looking…';
    }
    if (els.trackResult) els.trackResult.innerHTML = '';

    try {
      const response = await fetch(
        `/api/orders/${encodeURIComponent(number)}?email=${encodeURIComponent(email)}`,
        { headers: { Accept: 'application/json' } }
      );
      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (!response.ok || !data.order) {
        if (els.trackResult) {
          els.trackResult.innerHTML =
            '<div class="track-error">No order found with that number and email. Check the spelling and try again.</div>';
        }
        return;
      }

      rememberOrder(data.order);
      if (els.trackResult) {
        els.trackResult.innerHTML = trackCard(data.order);
        $('.track-card', els.trackResult)?.focus();
      }
    } catch {
      if (els.trackResult) {
        els.trackResult.innerHTML =
          '<div class="track-error">Could not reach the kitchen. Check your connection and try again.</div>';
      }
    } finally {
      if (els.trackSubmit) {
        els.trackSubmit.disabled = false;
        els.trackSubmit.textContent = 'Find my order';
      }
    }
  }

  /* ------------------------------------------------------------------
     Catalog loading
     ------------------------------------------------------------------ */

  function pruneCart() {
    if (!Array.isArray(state.cart)) state.cart = [];
    state.cart = state.cart.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (item.kind === 'catering') {
        const pack = getPackage(item.packageId);
        if (!pack || !isValidIsoDate(item.eventDate)) return false;
        item.guests = Math.min(
          pack.maxGuests,
          Math.max(pack.minGuests, Number(item.guests) || pack.minGuests)
        );
        return true;
      }
      const product = getProduct(item.productId);
      const variant = getVariant(item.productId, item.variantId);
      if (!product || !variant) return false;
      item.quantity = Math.min(99, Math.max(1, Number(item.quantity) || 1));
      return true;
    });
    writeStore(STORAGE.cart, state.cart);
  }

  function isPage(name) {
    return document.body.dataset.page === name;
  }

  // /shop?category=sobolo opens the shop on that shelf.
  function applyCategoryFromUrl() {
    if (!els.productGrid) return;
    const wanted = new URLSearchParams(window.location.search).get('category');
    if (wanted && state.catalog.categories.some((entry) => entry.id === wanted)) {
      state.filter = wanted;
    }
  }

  function syncShopUrl() {
    if (!isPage('shop')) return;
    const url = new URL(window.location.href);
    if (state.filter === 'all') url.searchParams.delete('category');
    else url.searchParams.set('category', state.filter);
    window.history.replaceState({}, '', url);
  }

  // Links saved from the old one-page site (/#shop etc.) go to the new pages.
  function redirectLegacyHash() {
    if (window.location.pathname !== '/') return false;
    const target = { '#shop': '/shop', '#catering': '/catering', '#story': '/about', '#faq': '/faq' }[
      window.location.hash
    ];
    if (!target) return false;
    window.location.replace(target);
    return true;
  }

  // The checkout page shows the form when there is something to buy,
  // and a friendly empty state otherwise.
  function syncCheckoutPage() {
    if (!els.checkoutView || els.checkoutView.hidden) return;
    const empty = cartLines().lines.length === 0;
    if (els.checkoutEmpty) els.checkoutEmpty.hidden = !empty;
    if (els.checkoutSteps) els.checkoutSteps.hidden = empty;
    if (els.checkoutGrid) els.checkoutGrid.hidden = empty;
  }

  // Prices written into page copy (e.g. the home page combo list) follow
  // the live catalogue, so changes made on the admin page show everywhere.
  function renderMenuPrices() {
    document.querySelectorAll('[data-price-of]').forEach((el) => {
      const product = getProduct(el.dataset.priceOf);
      if (product && product.variants[0]) el.textContent = shortMoney(product.variants[0].price);
    });
    document.querySelectorAll('[data-price-from]').forEach((el) => {
      const prices = catalogProducts()
        .filter((product) => product.category === el.dataset.priceFrom)
        .flatMap((product) => product.variants.map((variant) => variant.price));
      if (prices.length) el.textContent = shortMoney(Math.min(...prices));
    });
  }

  async function loadCatalog() {
    renderSkeletons();
    if (els.catalogError) els.catalogError.hidden = true;
    if (els.catalogEmpty) els.catalogEmpty.hidden = true;
    if (els.productGrid) els.productGrid.hidden = false;
    if (els.resultsMeta) els.resultsMeta.textContent = 'Loading the menu…';

    try {
      const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
      const data = await response.json();
      if (!data || !Array.isArray(data.products) || !data.catering || !data.delivery) {
        throw new Error('Catalog response was incomplete');
      }

      state.catalog = data;
      applyCategoryFromUrl();
      pruneCart();
      fillZoneSelects();
      renderPackages();
      updateBuilder(true);
      renderProducts();
      renderArtSlots();
      renderMenuPrices();
      renderCart();
      if (els.checkoutView && !els.checkoutView.hidden) renderCheckoutSummary();
      if (isPage('checkout')) syncCheckoutPage();
    } catch {
      if (els.productGrid) {
        els.productGrid.innerHTML = '';
        els.productGrid.hidden = true;
      }
      if (els.catalogError) els.catalogError.hidden = false;
      if (els.catalogEmpty) els.catalogEmpty.hidden = true;
      if (els.resultsMeta) els.resultsMeta.textContent = 'The menu is temporarily unavailable';
      else toast('Could not load the menu. Check your connection and try again.', 'error');
    }
  }

  /* ------------------------------------------------------------------
     Event wiring
     ------------------------------------------------------------------ */

  function bindProductEvents() {
    els.productGrid?.addEventListener('click', (event) => {
      const card = event.target.closest('.product-card');
      if (!card) return;
      const product = getProduct(card.dataset.productId);
      if (!product) return;
      const choice = choiceFor(product);

      const variantButton = event.target.closest('[data-variant]');
      if (variantButton) {
        choice.variantId = variantButton.dataset.variant;
        refreshProductCard(card, product, true);
        return;
      }

      const photoStep = event.target.closest('[data-photo-step]');
      if (photoStep) {
        const variant =
          product.variants.find((entry) => entry.id === choice.variantId) || product.variants[0];
        const current = Number($('.card-art', card)?.dataset.photoIndex || 0);
        showCardPhoto(card, product, variant, current + Number(photoStep.dataset.photoStep));
        return;
      }

      const stepButton = event.target.closest('[data-qty-step]');
      if (stepButton) {
        const delta = Number(stepButton.dataset.qtyStep);
        choice.qty = Math.max(1, Math.min(99, choice.qty + delta));
        refreshProductCard(card, product);
        return;
      }

      const addButton = event.target.closest('[data-add-to-cart]');
      if (addButton) {
        addProductToCart(product.id);
        addButton.classList.add('is-added');
        window.setTimeout(() => addButton.classList.remove('is-added'), 900);
        refreshProductCard(card, product);
      }
    });

    $$('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.filter = tab.dataset.category || 'all';
        syncShopUrl();
        renderProducts();
      });
    });

    els.productSearch?.addEventListener('input', () => {
      state.query = els.productSearch.value;
      renderProducts();
    });

    els.productSort?.addEventListener('change', () => {
      state.sort = els.productSort.value;
      renderProducts();
    });

    els.clearFilters?.addEventListener('click', () => {
      state.filter = 'all';
      state.query = '';
      state.sort = 'featured';
      if (els.productSearch) els.productSearch.value = '';
      if (els.productSort) els.productSort.value = 'featured';
      syncShopUrl();
      renderProducts();
    });

    els.retryCatalog?.addEventListener('click', loadCatalog);
  }

  function bindCateringEvents() {
    els.packageGrid?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-select-package]');
      if (!button) return;
      choosePackage(button.dataset.selectPackage);
    });

    els.guestRange?.addEventListener('input', () => {
      state.catering.guests = Number(els.guestRange.value);
      updateBuilder(true);
    });

    els.guestCount?.addEventListener('input', () => {
      if (els.guestCount.value === '') return;
      const pack = getPackage(state.catering.packageId);
      if (!pack) return;
      const raw = Number(els.guestCount.value);
      if (!Number.isFinite(raw)) return;
      state.catering.guests = Math.min(pack.maxGuests, Math.max(pack.minGuests, raw));
      updateBuilder(false);
    });

    els.guestCount?.addEventListener('change', () => {
      updateBuilder(true);
    });

    $$('[data-guest-step]').forEach((button) => {
      button.addEventListener('click', () => {
        const pack = getPackage(state.catering.packageId);
        if (!pack) return;
        const next = (Number(state.catering.guests) || pack.minGuests) + Number(button.dataset.guestStep);
        state.catering.guests = Math.min(pack.maxGuests, Math.max(pack.minGuests, next));
        updateBuilder(true);
      });
    });

    els.eventDate?.addEventListener('input', () => {
      state.catering.eventDate = els.eventDate.value;
      els.eventDate.removeAttribute('aria-invalid');
    });

    els.eventName?.addEventListener('input', () => {
      state.catering.eventName = els.eventName.value;
    });

    els.cateringAdd?.addEventListener('click', addCateringToCart);
  }

  function bindCartEvents() {
    els.cartOpen?.addEventListener('click', openCart);
    els.mobileCart?.addEventListener('click', openCart);
    $$('[data-close-cart]').forEach((button) => button.addEventListener('click', closeCart));

    els.cartItems?.addEventListener('click', (event) => {
      const line = event.target.closest('[data-line-id]');
      if (!line) return;
      const lineId = line.dataset.lineId;
      const stepButton = event.target.closest('[data-cart-step]');
      if (stepButton) {
        changeCartQuantity(lineId, Number(stepButton.dataset.cartStep));
        return;
      }
      if (event.target.closest('[data-cart-remove]')) removeCartLine(lineId);
    });

    els.cartZone?.addEventListener('change', () => setZone(els.cartZone.value));
    els.cartCheckout?.addEventListener('click', openCheckout);

    document.addEventListener('click', (event) => {
      if (
        els.cartLayer?.classList.contains('is-open') &&
        event.target.closest('[data-close-cart]')
      ) {
        closeCart();
      }
    });
  }

  function bindCheckoutEvents() {
    els.checkoutForm?.addEventListener('submit', submitOrder);

    els.checkoutView?.addEventListener('click', (event) => {
      const nextButton = event.target.closest('[data-next]');
      if (nextButton) {
        const target = Number(nextButton.dataset.next);
        if (validateStep(target - 1)) {
          setStep(target);
        } else {
          showCheckoutAlert('Please check the highlighted fields and try again.');
          focusFirstInvalid();
        }
        return;
      }

      const prevButton = event.target.closest('[data-prev]');
      if (prevButton) {
        setStep(Number(prevButton.dataset.prev));
        return;
      }

      const editButton = event.target.closest('[data-edit-step]');
      if (editButton) {
        setStep(Number(editButton.dataset.editStep));
        return;
      }

      if (event.target.closest('#test-card')) fillTestCard();
    });

    els.checkoutForm?.addEventListener('input', (event) => {
      const name = event.target.name;
      if (name && name !== 'paymentMethod') clearFieldError(name);
    });

    els.checkoutForm?.addEventListener('change', (event) => {
      if (event.target.name === 'paymentMethod') {
        clearFieldError('paymentMethod');
        updatePaymentUI();
      }
      if (event.target.name === 'acceptTerms') clearFieldError('acceptTerms');
    });

    els.zoneId?.addEventListener('change', () => setZone(els.zoneId.value));

    els.cardNumber?.addEventListener('input', () => {
      const digits = els.cardNumber.value.replace(/\D/g, '').slice(0, 19);
      els.cardNumber.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ');
      clearFieldError('cardNumber');
    });

    els.cardExpiry?.addEventListener('input', () => {
      const digits = els.cardExpiry.value.replace(/\D/g, '').slice(0, 4);
      els.cardExpiry.value =
        digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
      clearFieldError('cardExpiry');
    });

    els.cardCvc?.addEventListener('input', () => {
      els.cardCvc.value = els.cardCvc.value.replace(/\D/g, '').slice(0, 4);
      clearFieldError('cardCvc');
    });

    els.confirmPrint?.addEventListener('click', () => window.print());
  }

  function bindTrackEvents() {
    $$('[data-open-track]').forEach((button) => {
      button.addEventListener('click', () => openTrack());
    });
    $$('[data-close-track]').forEach((button) => {
      button.addEventListener('click', closeTrack);
    });
    els.trackForm?.addEventListener('submit', submitTrack);
    els.trackOther?.addEventListener('click', () => {
      if (els.trackOrder) els.trackOrder.value = '';
      if (els.trackEmail) els.trackEmail.value = '';
      if (els.trackResult) els.trackResult.innerHTML = '';
      showTrackForm(true);
      els.trackOrder?.focus();
    });
    els.trackDialog?.addEventListener('click', (event) => {
      if (event.target === els.trackDialog) closeTrack();
    });
  }

  function bindChromeEvents() {
    els.menuToggle?.addEventListener('click', toggleMobileMenu);

    els.mobileMenu?.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) closeMobileMenu();
    });

    document.addEventListener('click', (event) => {
      if (
        els.mobileMenu &&
        !els.mobileMenu.hidden &&
        !event.target.closest('#mobile-menu') &&
        !event.target.closest('#menu-toggle')
      ) {
        closeMobileMenu();
      }
    });

    const onScroll = () => {
      els.siteHeader?.classList.toggle('is-scrolled', window.scrollY > 8);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function initReveal() {
    const nodes = $$('.reveal');
    if (!nodes.length) return;
    if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('is-in'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' }
    );
    nodes.forEach((node) => observer.observe(node));
  }

  function init() {
    Object.assign(els, {
      toastRegion: document.getElementById('toast-region'),
      productGrid: document.getElementById('product-grid'),
      catalogEmpty: document.getElementById('catalog-empty'),
      catalogError: document.getElementById('catalog-error'),
      resultsMeta: document.getElementById('results-meta'),
      productSearch: document.getElementById('product-search'),
      productSort: document.getElementById('product-sort'),
      clearFilters: document.getElementById('clear-filters'),
      retryCatalog: document.getElementById('retry-catalog'),
      packageGrid: document.getElementById('package-grid'),
      cateringAdd: document.getElementById('catering-add'),
      cateringBuilder: document.getElementById('catering-builder'),
      builderTitle: document.getElementById('builder-title'),
      builderSub: document.getElementById('builder-sub'),
      guestHint: document.getElementById('guest-hint'),
      guestRange: document.getElementById('guest-range'),
      guestCount: document.getElementById('guest-count'),
      eventDate: document.getElementById('event-date'),
      eventName: document.getElementById('event-name'),
      leadNote: document.getElementById('lead-note'),
      quotePackage: document.getElementById('quote-package'),
      quotePerGuest: document.getElementById('quote-per-guest'),
      quoteGuests: document.getElementById('quote-guests'),
      quoteBase: document.getElementById('quote-base'),
      quoteDiscountRow: document.getElementById('quote-discount-row'),
      quoteDiscount: document.getElementById('quote-discount'),
      quoteDiscountLabel: document.getElementById('quote-discount-label'),
      quoteTotal: document.getElementById('quote-total'),

      cartOpen: document.getElementById('cart-open'),
      mobileCart: document.getElementById('mobile-cart'),
      cartCount: document.getElementById('cart-count'),
      cartCountLabel: document.getElementById('cart-count-label'),
      cartItems: document.getElementById('cart-items'),
      cartEmpty: document.getElementById('cart-empty'),
      cartFooter: document.getElementById('cart-footer'),
      cartCheckout: document.getElementById('cart-checkout'),
      cartSubtotal: document.getElementById('cart-subtotal'),
      cartDiscountRow: document.getElementById('cart-discount-row'),
      cartDiscount: document.getElementById('cart-discount'),
      cartDelivery: document.getElementById('cart-delivery'),
      cartTotal: document.getElementById('cart-total'),
      cartZone: document.getElementById('cart-zone'),
      cartLayer: document.getElementById('cart-layer'),
      cartDrawer: document.getElementById('cart-drawer'),
      freeDelivery: document.getElementById('free-delivery'),
      freeText: document.getElementById('free-text'),
      freeAmount: document.getElementById('free-amount'),
      freeFill: document.getElementById('free-fill'),
      mobileBar: document.getElementById('mobile-bar'),
      mobileCount: document.getElementById('mobile-count'),
      mobileTotal: document.getElementById('mobile-total'),

      storeView: document.getElementById('store-view'),
      checkoutView: document.getElementById('checkout-view'),
      checkoutEmpty: document.getElementById('checkout-empty'),
      checkoutSteps: document.getElementById('checkout-steps'),
      checkoutGrid: document.querySelector('.checkout-grid'),
      confirmationView: document.getElementById('confirmation-view'),
      checkoutForm: document.getElementById('checkout-form'),
      checkoutAlert: document.getElementById('checkout-alert'),
      checkoutBackToShop: document.getElementById('checkout-back-to-shop'),
      zoneId: document.getElementById('zoneId'),
      acceptTerms: document.getElementById('acceptTerms'),
      placeOrder: document.getElementById('place-order'),
      placeOrderLabel: document.getElementById('place-order-label'),
      cardFields: document.getElementById('card-fields'),
      deliveryPaymentNote: document.getElementById('delivery-payment-note'),
      cardName: document.getElementById('cardName'),
      cardNumber: document.getElementById('cardNumber'),
      cardExpiry: document.getElementById('cardExpiry'),
      cardCvc: document.getElementById('cardCvc'),
      preferredDate: document.getElementById('preferredDate'),

      summaryCount: document.getElementById('summary-count'),
      summaryItems: document.getElementById('summary-items'),
      summarySubtotal: document.getElementById('summary-subtotal'),
      summaryDiscountRow: document.getElementById('summary-discount-row'),
      summaryDiscount: document.getElementById('summary-discount'),
      summaryDelivery: document.getElementById('summary-delivery'),
      summaryTotal: document.getElementById('summary-total'),
      summaryDeliveryNote: document.getElementById('summary-delivery-note'),
      reviewContact: document.getElementById('review-contact'),
      reviewDelivery: document.getElementById('review-delivery'),
      reviewPayment: document.getElementById('review-payment'),

      confirmName: document.getElementById('confirm-name'),
      confirmNumber: document.getElementById('confirm-number'),
      confirmDelivery: document.getElementById('confirm-delivery'),
      confirmPayment: document.getElementById('confirm-payment'),
      confirmTiming: document.getElementById('confirm-timing'),
      confirmItems: document.getElementById('confirm-items'),
      confirmTotals: document.getElementById('confirm-totals'),
      confirmShop: document.getElementById('confirm-shop'),
      confirmPrint: document.getElementById('confirm-print'),

      trackDialog: document.getElementById('track-dialog'),
      trackForm: document.getElementById('track-form'),
      trackOrder: document.getElementById('track-order'),
      trackEmail: document.getElementById('track-email'),
      trackSubmit: document.getElementById('track-submit'),
      trackResult: document.getElementById('track-result'),
      trackList: document.getElementById('track-list'),
      trackOther: document.getElementById('track-other'),
      trackSub: document.getElementById('track-sub'),

      siteHeader: document.getElementById('site-header'),
      menuToggle: document.getElementById('menu-toggle'),
      mobileMenu: document.getElementById('mobile-menu'),
      year: document.getElementById('year'),
    });

    if (els.cartLayer) els.cartLayer.setAttribute('aria-hidden', 'true');
    if (els.mobileBar) els.mobileBar.hidden = true;
    if (els.year) els.year.textContent = String(new Date().getFullYear());

    if (!Array.isArray(state.cart)) state.cart = [];
    if (!Array.isArray(state.recentOrders)) state.recentOrders = [];

    const today = isoDateLocal(new Date());
    if (els.preferredDate) {
      els.preferredDate.min = today;
      els.preferredDate.max = isoDateLocal(addDaysLocal(new Date(), 120));
    }

    if (redirectLegacyHash()) return;
    if (isPage('checkout')) {
      showView('checkout', { scroll: false });
      setStep(1, false);
      syncCheckoutPage();
    }

    renderArtSlots();
    renderCart();
    updatePaymentUI();
    initReveal();
    bindProductEvents();
    bindCateringEvents();
    bindCartEvents();
    bindCheckoutEvents();
    bindTrackEvents();
    bindChromeEvents();
    loadCatalog();
  }

  init();
})();
