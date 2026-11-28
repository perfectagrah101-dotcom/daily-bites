(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const STATUS = {
    confirmed: { label: 'New', next: 'preparing', nextLabel: 'Start preparing' },
    preparing: { label: 'Preparing', next: 'out_for_delivery', nextLabel: 'Out for delivery' },
    out_for_delivery: { label: 'Out for delivery', next: 'delivered', nextLabel: 'Mark delivered' },
    delivered: { label: 'Delivered' },
    cancelled: { label: 'Cancelled' },
  };
  const ACTIVE = ['confirmed', 'preparing', 'out_for_delivery'];
  const REFRESH_MS = 30_000;

  const state = { eventFilter: 'upcoming', orders: [], filter: 'active', query: '', seen: new Set(), firstLoad: true, timer: 0, view: '', prices: null };

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const money = (pesewas) =>
    `GH₵${(Number(pesewas || 0) / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function when(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const mins = Math.round((Date.now() - date.getTime()) / 60000);
    const time = date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (mins < 1) return `just now · ${time}`;
    if (mins < 60) return `${mins} min ago · ${time}`;
    if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago · ${time}`;
    return time;
  }

  // 024 123 4567 → 233241234567 for WhatsApp links.
  function whatsappNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.startsWith('233')) return digits;
    if (digits.startsWith('0')) return `233${digits.slice(1)}`;
    return digits;
  }

  function toast(message, kind = '') {
    const el = $('#toast');
    el.textContent = message;
    el.className = `a-toast${kind ? ` a-toast--${kind}` : ''}`;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (el.hidden = true), 3200);
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      ...options,
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (response.status === 401 && path !== '/api/admin/login') {
      show('login');
      throw new Error('signed_out');
    }
    if (!response.ok) {
      const error = new Error(data.message || 'Something went wrong.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function show(view) {
    $('#boot').hidden = true;
    state.view = view;
    for (const name of ['disabled', 'login', 'orders', 'events', 'prices', 'photos']) $(`#view-${name}`).hidden = name !== view;
    const signedIn = ['orders', 'events', 'prices', 'photos'].includes(view);
    $('#header-actions').hidden = !signedIn;
    $('#view-switch').hidden = !signedIn;
    $$('.a-switch-btn').forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    clearInterval(state.timer);
    if (view === 'orders' || view === 'events') {
      renderCurrent();
      loadOrders({ quiet: true });
      state.timer = setInterval(() => {
        if (!document.hidden) loadOrders({ quiet: true });
      }, REFRESH_MS);
    }
    if (view === 'prices') loadPrices();
    if (view === 'photos') loadPhotos();
    if (view === 'login') setTimeout(() => $('#password').focus(), 30);
  }

  /* ---------- rendering ---------- */

  function itemLine(item) {
    if (item.kind === 'catering') {
      const extra = [`${item.guests} guests`, item.eventDate && `event ${item.eventDate}`, item.eventName]
        .filter(Boolean)
        .join(' · ');
      return `<li><span><strong>${esc(item.name)}</strong> <small>${esc(extra)}</small></span><span>${money(item.total)}</span></li>`;
    }
    return `<li><span><strong>${esc(item.quantity)} × ${esc(item.name)}</strong> <small>${esc(item.variantLabel || '')}</small></span><span>${money(item.total)}</span></li>`;
  }

  /* ---------- events (catering bookings) ---------- */

  const cateringLines = (order) => (order.items || []).filter((item) => item.kind === 'catering');
  const eventDateOf = (order) => cateringLines(order).map((item) => item.eventDate).filter(Boolean).sort()[0] || '';

  function localDate(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function daysUntil(iso) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((localDate(iso) - today) / 86_400_000);
  }

  function whenLabel(days) {
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    if (days > 1) return `In ${days} days`;
    if (days === -1) return 'Yesterday';
    return `${-days} days ago`;
  }

  function eventBanner(order) {
    const iso = eventDateOf(order);
    if (!iso) return '';
    const date = localDate(iso);
    const days = daysUntil(iso);
    const whenClass = days < 0 ? ' a-event-when--past' : days <= 3 ? ' a-event-when--soon' : '';
    const lines = cateringLines(order)
      .map((item) => {
        const title = item.eventName || item.name;
        const detail = [
          item.eventName ? `<strong>${esc(item.name)}</strong>` : '',
          `<strong>${esc(item.guests)} guests</strong>`,
          item.eventDate && item.eventDate !== iso ? `on ${esc(item.eventDate)}` : '',
        ].filter(Boolean).join(' · ');
        return `<h3>${esc(title)}</h3><p>${detail}</p>`;
      })
      .join('');
    const longDate = date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return `
      <div class="a-event">
        <div class="a-event-date" role="img" aria-label="${esc(longDate)}">
          <span>${esc(date.toLocaleDateString('en-GB', { weekday: 'short' }))}</span>
          <strong>${date.getDate()}</strong>
          <span>${esc(date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }))}</span>
        </div>
        <div class="a-event-info">
          <p class="a-event-when${whenClass}">${esc(whenLabel(days))}</p>
          ${lines}
        </div>
      </div>`;
  }

  function eventMatches(order) {
    const iso = eventDateOf(order);
    if (!iso) return false;
    const cancelled = order.status === 'cancelled';
    const upcoming = daysUntil(iso) >= 0;
    if (state.eventFilter === 'upcoming') return !cancelled && upcoming;
    if (state.eventFilter === 'past') return !cancelled && !upcoming;
    if (state.eventFilter === 'cancelled') return cancelled;
    return true;
  }

  function renderEvents() {
    const events = state.orders.filter((order) => eventDateOf(order));
    const upcoming = events.filter((order) => order.status !== 'cancelled' && daysUntil(eventDateOf(order)) >= 0);
    const thisWeek = upcoming.filter((order) => daysUntil(eventDateOf(order)) <= 7);
    const guests = upcoming.reduce(
      (sum, order) => sum + cateringLines(order).reduce((n, item) => n + (Number(item.guests) || 0), 0),
      0
    );
    const tiles = [
      ['Upcoming events', upcoming.length],
      ['Next 7 days', thisWeek.length],
      ['Guests to serve', guests],
      ['Upcoming value', money(upcoming.reduce((sum, order) => sum + (order.totals?.total || 0), 0))],
    ];
    $('#event-stats').innerHTML = tiles
      .map(([label, value]) => `<div class="a-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`)
      .join('');

    const ascending = state.eventFilter === 'upcoming';
    const list = events
      .filter(eventMatches)
      .sort((a, b) => (ascending ? 1 : -1) * eventDateOf(a).localeCompare(eventDateOf(b)));
    const none = 'No events booked yet. Catering bookings appear here automatically.';
    const empty = {
      upcoming: events.length ? 'No upcoming events.' : none,
      past: 'No past events.',
      cancelled: 'No cancelled events.',
      all: none,
    };
    $('#events').innerHTML = list.length
      ? list.map((order) => orderCard(order, { event: true })).join('')
      : `<p class="a-empty">${empty[state.eventFilter]}</p>`;
    $$('[data-event-filter]').forEach((tab) => {
      const active = tab.dataset.eventFilter === state.eventFilter;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
  }

  // Orders are always re-rendered (it also keeps the tab title's count fresh).
  function renderCurrent() {
    render();
    if (state.view === 'events') renderEvents();
  }

  function orderCard(order, options = {}) {
    const status = STATUS[order.status] || { label: order.status };
    const paid = order.paymentStatus === 'paid';
    const c = order.customer || {};
    const d = order.delivery || {};
    const isNew = !state.firstLoad && !state.seen.has(order.number);
    const address = [d.address, d.city].filter(Boolean).join(', ');
    const extras = [
      d.landmark && `Landmark: ${d.landmark}`,
      d.preferredDate && `Preferred date: ${d.preferredDate}`,
      d.notes && `Notes: ${d.notes}`,
    ].filter(Boolean);

    const nextButton = status.next
      ? `<button type="button" class="a-btn a-btn--primary" data-set-status="${status.next}">${esc(status.nextLabel)}</button>`
      : '';
    const cancelButton = ACTIVE.includes(order.status)
      ? `<button type="button" class="a-btn a-btn--quiet" data-set-status="cancelled">Cancel order</button>`
      : '';
    const reopenButton = order.status === 'cancelled' || order.status === 'delivered'
      ? `<button type="button" class="a-btn a-btn--quiet" data-set-status="confirmed">Reopen</button>`
      : '';
    const payButton = paid
      ? `<button type="button" class="a-btn a-btn--quiet" data-set-payment="due_on_delivery">Mark unpaid</button>`
      : `<button type="button" class="a-btn a-btn--outline" data-set-payment="paid">Mark paid</button>`;

    return `
      <article class="a-order a-order--${esc(order.status)}${isNew ? ' is-new' : ''}" data-number="${esc(order.number)}">
        ${options.event ? eventBanner(order) : ''}
        <header class="a-order-head">
          <div>
            <h2>${esc(order.number)}${isNew ? ' <span class="a-new">New</span>' : ''}</h2>
            <p class="a-muted">${esc(when(order.createdAt))}</p>
          </div>
          <div class="a-pills">
            <span class="a-pill a-pill--${esc(order.status)}">${esc(status.label)}</span>
            <span class="a-pill ${paid ? 'a-pill--paid' : 'a-pill--due'}">${paid ? 'Paid' : 'Pay on delivery'}</span>
          </div>
        </header>

        <div class="a-order-grid">
          <section>
            <h3>Customer</h3>
            <p><strong>${esc(`${c.firstName || ''} ${c.lastName || ''}`.trim())}</strong></p>
            <p class="a-contact">
              <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>
              <a href="https://wa.me/${esc(whatsappNumber(c.phone))}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
            </p>
            <p><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p>
          </section>
          <section>
            <h3>${options.event ? 'Venue / delivery' : 'Delivery'}</h3>
            <p><strong>${esc(d.zoneLabel || '')}</strong></p>
            ${address ? `<p>${esc(address)}</p>` : ''}
            ${extras.map((line) => `<p class="a-muted">${esc(line)}</p>`).join('')}
          </section>
          <section class="a-items">
            <h3>Items</h3>
            <ul>${(order.items || []).map(itemLine).join('')}</ul>
            <dl>
              <div><dt>Delivery</dt><dd>${money(order.totals?.deliveryFee)}</dd></div>
              ${order.totals?.discount ? `<div><dt>Discount</dt><dd>−${money(order.totals.discount)}</dd></div>` : ''}
              <div class="a-total"><dt>Total to collect</dt><dd>${money(order.totals?.total)}</dd></div>
            </dl>
          </section>
        </div>

        <footer class="a-order-actions">
          ${nextButton}${payButton}${cancelButton}${reopenButton}
        </footer>
      </article>`;
  }

  function matches(order) {
    if (state.filter === 'active' && !ACTIVE.includes(order.status)) return false;
    if (state.filter === 'delivered' && order.status !== 'delivered') return false;
    if (state.filter === 'cancelled' && order.status !== 'cancelled') return false;
    if (!state.query) return true;
    const c = order.customer || {};
    const haystack = `${order.number} ${c.firstName} ${c.lastName} ${c.phone} ${c.email}`.toLowerCase();
    const q = state.query.toLowerCase();
    return haystack.includes(q) || String(c.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '\u0000');
  }

  function renderStats() {
    const today = new Date().toDateString();
    const todays = state.orders.filter(
      (o) => new Date(o.createdAt).toDateString() === today && o.status !== 'cancelled'
    );
    const count = (s) => state.orders.filter((o) => o.status === s).length;
    const unpaid = state.orders.filter(
      (o) => o.status !== 'cancelled' && o.paymentStatus !== 'paid'
    );
    const tiles = [
      ['New', count('confirmed')],
      ['Preparing', count('preparing')],
      ['Out for delivery', count('out_for_delivery')],
      ["Today's orders", todays.length],
      ["Today's sales", money(todays.reduce((sum, o) => sum + (o.totals?.total || 0), 0))],
      ['Still to collect', money(unpaid.reduce((sum, o) => sum + (o.totals?.total || 0), 0))],
    ];
    $('#stats').innerHTML = tiles
      .map(([label, value]) => `<div class="a-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`)
      .join('');
  }

  function render() {
    renderStats();
    const list = state.orders.filter(matches);
    $('#orders').innerHTML = list.length
      ? list.map(orderCard).join('')
      : `<p class="a-empty">${state.orders.length ? 'No orders match this view.' : 'No orders yet. New orders appear here automatically.'}</p>`;
    $$('.a-tab').forEach((tab) => {
      const active = tab.dataset.filter === state.filter;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    const waiting = state.orders.filter((o) => o.status === 'confirmed').length;
    document.title = `${waiting ? `(${waiting}) ` : ''}Admin — The Daily Bites & Sips`;
  }

  async function loadOrders({ quiet = false } = {}) {
    try {
      const data = await api('/api/admin/orders');
      const fresh = data.orders || [];
      const newOnes = state.firstLoad ? [] : fresh.filter((o) => !state.seen.has(o.number));
      state.orders = fresh;
      renderCurrent();
      for (const order of fresh) state.seen.add(order.number);
      state.firstLoad = false;
      $('#orders-error').textContent = '';
      $('#events-error').textContent = '';
      const updated = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · refreshes every 30 s`;
      $('#updated-at').textContent = updated;
      $('#events-updated').textContent = updated;
      if (newOnes.length) toast(`${newOnes.length} new order${newOnes.length > 1 ? 's' : ''}!`, 'new');
      else if (!quiet) toast('Orders up to date');
    } catch (error) {
      if (error.message === 'signed_out') return;
      const message = 'Could not load orders. Check your connection; retrying automatically.';
      $('#orders-error').textContent = message;
      $('#events-error').textContent = message;
    }
  }

  async function updateOrder(number, changes, button) {
    const card = button.closest('.a-order');
    $$('button', card).forEach((b) => (b.disabled = true));
    try {
      const { order } = await api(`/api/admin/orders/${encodeURIComponent(number)}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
      });
      state.orders = state.orders.map((o) => (o.number === order.number ? order : o));
      renderCurrent();
      toast(`${order.number} updated`);
    } catch (error) {
      if (error.message === 'signed_out') return;
      $$('button', card).forEach((b) => (b.disabled = false));
      toast(error.message || 'Could not update the order.', 'error');
    }
  }

  /* ---------- photos ---------- */

  const MAX_SIDE = 1600;

  // Shrinks big phone photos before upload (and fixes their rotation).
  async function preparePhoto(file) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      if (blob) return blob;
    } catch {
      // Fall through and try sending the file as it is.
    }
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= 6 * 1024 * 1024) return file;
    throw new Error('This photo type cannot be used. Please choose a JPG or PNG photo.');
  }

  // Matches the shop: only original combo flyers sit on pink.
  const frameClass = (product, url) =>
    product.photoFit === 'contain' && !String(url).startsWith('/uploads/') ? ' a-photo-frame--contain' : '';

  function photoTile(product, photo, index, extra) {
    const contain = frameClass(product, photo.url);
    const canRemove = extra || product.photos.length > 1;
    return `
      <div class="a-photo">
        <div class="a-photo-frame${contain}">
          <img src="${esc(photo.url)}" alt="${esc(`${product.name} photo ${index + 1}`)}" loading="lazy">
          ${index === 0 && !extra ? '<span class="a-photo-tag">Main</span>' : ''}
        </div>
        <div class="a-photo-actions">
          <button type="button" data-photo-action="replace" data-index="${index}">Replace</button>
          ${index > 0 && !extra ? `<button type="button" data-photo-action="main" data-index="${index}">Make main</button>` : ''}
          ${canRemove ? `<button type="button" data-photo-action="remove" data-index="${index}">Remove</button>` : ''}
        </div>
      </div>`;
  }

  function variantTile(product, variant) {
    const contain = frameClass(product, variant.photo);
    return `
      <div class="a-photo">
        <div class="a-photo-frame${contain}">
          <img src="${esc(variant.photo)}" alt="${esc(`${product.name}, ${variant.label}`)}" loading="lazy">
          <span class="a-photo-tag">${esc(variant.label)}</span>
        </div>
        <div class="a-photo-actions">
          <button type="button" data-photo-action="variant" data-variant="${esc(variant.id)}">Replace</button>
          ${variant.changed ? `<button type="button" data-photo-action="variant-reset" data-variant="${esc(variant.id)}">Use original</button>` : ''}
        </div>
      </div>`;
  }

  function addTile(product) {
    return `<button type="button" class="a-photo-add" data-photo-action="add" aria-label="Add a photo of ${esc(product.name)}"><span aria-hidden="true">+</span>Add photo</button>`;
  }

  function photoProduct(product, max) {
    const canAdd = product.photos.length < max;
    const bySize = product.variants.length > 0;
    // Products with a photo per size (plantain chips) show those first; their
    // other photos are extras customers can flip to.
    const gallery = bySize
      ? `<p class="a-photo-sub">Photo for each size</p>
         <div class="a-photo-grid">${product.variants.map((variant) => variantTile(product, variant)).join('')}</div>
         <p class="a-photo-sub">Extra photos</p>
         <div class="a-photo-grid">
           ${product.photos.slice(1).map((photo, i) => photoTile(product, photo, i + 1, true)).join('')}
           ${canAdd ? addTile(product) : ''}
         </div>`
      : `<div class="a-photo-grid">
           ${product.photos.map((photo, index) => photoTile(product, photo, index, false)).join('')}
           ${canAdd ? addTile(product) : ''}
         </div>`;
    return `
      <div class="a-photo-product" data-photo-product="${esc(product.id)}">
        <div class="a-photo-head">
          <h3>${esc(product.name)}</h3>
          ${product.changed ? '<button type="button" class="a-btn a-btn--quiet" data-photo-action="reset">Put back original photos</button>' : ''}
        </div>
        ${gallery}
      </div>`;
  }

  function renderPhotos() {
    const data = state.photos;
    $('#photos').innerHTML = data.categories
      .map((category) => {
        const items = data.products.filter((product) => product.category === category.id);
        if (!items.length) return '';
        return `
          <section class="a-price-group">
            <h2>${esc(category.label)}</h2>
            ${items.map((product) => photoProduct(product, data.maxPhotos)).join('')}
          </section>`;
      })
      .join('');
  }

  async function loadPhotos() {
    $('#photos-error').textContent = '';
    try {
      state.photos = await api('/api/admin/photos');
      renderPhotos();
    } catch (error) {
      if (error.message === 'signed_out') return;
      $('#photos').innerHTML = '';
      $('#photos-error').textContent = 'Could not load photos. Check your connection and press Refresh.';
    }
  }

  function setBusy(productId, message) {
    const block = $(`[data-photo-product="${productId}"]`);
    if (!block) return;
    block.classList.toggle('is-busy', Boolean(message));
    $('.a-photo-busy', block)?.remove();
    if (message) $('.a-photo-head', block).insertAdjacentHTML('beforeend', `<span class="a-photo-busy">${esc(message)}</span>`);
  }

  async function uploadPhoto(target, file) {
    setBusy(target.productId, 'Uploading…');
    try {
      const blob = await preparePhoto(file);
      const query = new URLSearchParams({ action: target.action });
      if (target.index !== undefined) query.set('index', target.index);
      if (target.variant) query.set('variant', target.variant);
      state.photos = await api(`/api/admin/photos/${encodeURIComponent(target.productId)}?${query}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': blob.type || 'image/jpeg' },
        body: blob,
      });
      renderPhotos();
      toast(target.action === 'add' ? 'Photo added. The shop is updated.' : 'Photo replaced. The shop is updated.');
    } catch (error) {
      if (error.message === 'signed_out') return;
      setBusy(target.productId, '');
      toast(error.status === 413 ? 'That photo is too big. Try a smaller one.' : error.message || 'Could not upload the photo.', 'error');
    }
  }

  async function changePhoto(productId, body) {
    setBusy(productId, 'Saving…');
    try {
      state.photos = await api(`/api/admin/photos/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      renderPhotos();
      toast('Photos updated. The shop is updated.');
    } catch (error) {
      if (error.message === 'signed_out') return;
      setBusy(productId, '');
      toast(error.message || 'Could not update the photos.', 'error');
    }
  }

  let pendingUpload = null;

  $('#photos').addEventListener('click', (event) => {
    const button = event.target.closest('[data-photo-action]');
    if (!button) return;
    const productId = button.closest('[data-photo-product]').dataset.photoProduct;
    const action = button.dataset.photoAction;
    const index = button.dataset.index;

    if (action === 'add' || action === 'replace' || action === 'variant') {
      pendingUpload = { productId, action, index, variant: button.dataset.variant };
      const input = $('#photo-file');
      input.value = '';
      input.click();
      return;
    }
    if (action === 'remove' && !window.confirm('Remove this photo from the shop?')) return;
    if (action === 'reset' && !window.confirm('Put back the original photos for this product? Photos you uploaded for it will be deleted.')) return;
    changePhoto(productId, { action, index: index === undefined ? undefined : Number(index), variantId: button.dataset.variant });
  });

  $('#photo-file').addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file || !pendingUpload) return;
    const target = pendingUpload;
    pendingUpload = null;
    uploadPhoto(target, file);
  });

  /* ---------- prices ---------- */

  // "25", "25.5", "GH₵1,200.00" → pesewas; null if it is not a price.
  function parseCedis(text) {
    const cleaned = String(text || '').replace(/gh₵|ghs|₵|,|\s/gi, '');
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(cleaned)) return null;
    return Math.round(Number(cleaned) * 100);
  }

  const cedisInput = (pesewas) => {
    const value = Number(pesewas) / 100;
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  };

  function priceField({ kind, ids, label, price, standardPrice, allowZero = false, name }) {
    const data = Object.entries(ids).map(([key, value]) => `data-${key}="${esc(value)}"`).join(' ');
    const id = `price-${kind}-${Object.values(ids).join('-')}`;
    return `
      <label class="a-price-field" for="${esc(id)}">
        <span>${esc(label)}</span>
        <span class="a-money"><b aria-hidden="true">GH₵</b>
          <input id="${esc(id)}" type="text" inputmode="decimal" autocomplete="off"
            value="${esc(cedisInput(price))}" data-kind="${kind}" ${data}
            data-saved="${price}" data-standard="${standardPrice}" ${allowZero ? 'data-allow-zero="1"' : ''}
            aria-label="${esc(`${name} ${label} price in cedis`)}">
        </span>
        <span class="a-price-note" data-note></span>
      </label>`;
  }

  function renderPrices() {
    const data = state.prices;
    const groups = data.categories.map((category) => {
      const items = data.products.filter((product) => product.category === category.id);
      if (!items.length) return '';
      return `
        <section class="a-price-group">
          <h2>${esc(category.label)}</h2>
          ${items.map((product) => `
            <div class="a-price-row">
              ${product.photo ? `<img class="a-price-thumb" src="${esc(product.photo)}" alt="" width="52" height="52" loading="lazy">` : '<span class="a-price-thumb"></span>'}
              <p class="a-price-name">${esc(product.name)}</p>
              <div class="a-price-fields">
                ${product.variants.map((variant) => priceField({
                  kind: 'product',
                  ids: { product: product.id, variant: variant.id },
                  label: variant.label,
                  price: variant.price,
                  standardPrice: variant.standardPrice,
                  name: product.name,
                })).join('')}
              </div>
            </div>`).join('')}
        </section>`;
    });

    groups.push(`
      <section class="a-price-group">
        <h2>Catering</h2>
        <p>Price per guest. Big-group discounts are taken off automatically.</p>
        ${data.catering.map((pack) => `
          <div class="a-price-row a-price-row--plain">
            <p class="a-price-name">${esc(pack.name)}<small>${esc(`${pack.minGuests}–${pack.maxGuests} guests`)}</small></p>
            <div class="a-price-fields">
              ${priceField({ kind: 'catering', ids: { package: pack.id }, label: 'Per guest', price: pack.price, standardPrice: pack.standardPrice, name: pack.name })}
            </div>
          </div>`).join('')}
      </section>`);

    groups.push(`
      <section class="a-price-group">
        <h2>Delivery fees</h2>
        <p>Use 0 for free. Orders over GH₵200 still get free delivery.</p>
        ${data.delivery.map((zone) => `
          <div class="a-price-row a-price-row--plain">
            <p class="a-price-name">${esc(zone.label)}</p>
            <div class="a-price-fields">
              ${priceField({ kind: 'delivery', ids: { zone: zone.id }, label: 'Fee', price: zone.price, standardPrice: zone.standardPrice, allowZero: true, name: zone.label })}
            </div>
          </div>`).join('')}
      </section>`);

    $('#prices').innerHTML = groups.join('');
    $$('#prices input').forEach(checkField);
    updateSavebar();
  }

  function checkField(input) {
    const field = input.closest('.a-price-field');
    const note = $('[data-note]', field);
    const value = parseCedis(input.value);
    const saved = Number(input.dataset.saved);
    const standard = Number(input.dataset.standard);
    const allowZero = input.dataset.allowZero === '1';
    const invalid = value === null || (!allowZero && value < 1) || value > 10_000_000;

    field.classList.toggle('is-invalid', invalid);
    field.classList.toggle('is-changed', !invalid && value !== saved);
    input.setAttribute('aria-invalid', String(invalid));

    if (invalid) {
      note.textContent = input.value.trim() ? 'Type a price like 25 or 25.50' : 'Price needed';
    } else if (value !== saved) {
      note.textContent = `Was ${money(saved)}`;
    } else if (saved !== standard) {
      note.innerHTML = `Standard ${esc(money(standard))} · <button type="button" data-reset>Use standard</button>`;
    } else {
      note.textContent = '';
    }
    return { invalid, changed: !invalid && value !== saved, value };
  }

  function pendingChanges() {
    const changes = [];
    let invalid = 0;
    for (const input of $$('#prices input')) {
      const result = checkField(input);
      if (result.invalid) invalid += 1;
      if (!result.changed) continue;
      const change = { kind: input.dataset.kind, price: result.value };
      if (change.kind === 'product') Object.assign(change, { productId: input.dataset.product, variantId: input.dataset.variant });
      if (change.kind === 'catering') change.packageId = input.dataset.package;
      if (change.kind === 'delivery') change.zoneId = input.dataset.zone;
      changes.push(change);
    }
    return { changes, invalid };
  }

  function updateSavebar() {
    const { changes, invalid } = pendingChanges();
    const bar = $('#savebar');
    bar.classList.toggle('has-changes', changes.length > 0);
    $('#prices-save').disabled = changes.length === 0 || invalid > 0;
    $('#prices-undo').hidden = changes.length === 0 && invalid === 0;
    $('#save-status').textContent = invalid
      ? `Fix ${invalid} price${invalid > 1 ? 's' : ''} before saving`
      : changes.length
        ? `${changes.length} unsaved change${changes.length > 1 ? 's' : ''}`
        : 'All prices saved';
  }

  const hasUnsavedPrices = () => state.view === 'prices' && state.prices && pendingChanges().changes.length > 0;

  async function loadPrices() {
    $('#prices-error').textContent = '';
    try {
      state.prices = await api('/api/admin/prices');
      renderPrices();
    } catch (error) {
      if (error.message === 'signed_out') return;
      $('#prices').innerHTML = '';
      $('#prices-error').textContent = 'Could not load prices. Check your connection and press Refresh.';
    }
  }

  async function savePrices() {
    const { changes, invalid } = pendingChanges();
    if (invalid || !changes.length) return;
    const button = $('#prices-save');
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      state.prices = await api('/api/admin/prices', { method: 'PUT', body: JSON.stringify({ changes }) });
      renderPrices();
      toast(`Saved ${changes.length} price${changes.length > 1 ? 's' : ''}. The shop is updated.`);
    } catch (error) {
      if (error.message === 'signed_out') return;
      toast(error.message || 'Could not save prices.', 'error');
      updateSavebar();
    } finally {
      button.textContent = 'Save prices';
    }
  }

  $('#prices').addEventListener('input', (event) => {
    if (event.target.matches('input')) updateSavebar();
  });

  $('#prices').addEventListener('click', (event) => {
    const reset = event.target.closest('[data-reset]');
    if (!reset) return;
    event.preventDefault();
    const input = $('input', reset.closest('.a-price-field'));
    input.value = cedisInput(input.dataset.standard);
    updateSavebar();
    input.focus();
  });

  $('#prices-form').addEventListener('submit', (event) => {
    event.preventDefault();
    savePrices();
  });

  $('#prices-undo').addEventListener('click', () => {
    renderPrices();
    toast('Changes undone');
  });

  $('#view-switch').addEventListener('click', (event) => {
    const button = event.target.closest('[data-view]');
    if (!button || button.dataset.view === state.view) return;
    if (hasUnsavedPrices() && !window.confirm('You have prices that are not saved. Leave without saving?')) return;
    show(button.dataset.view);
  });

  window.addEventListener('beforeunload', (event) => {
    if (hasUnsavedPrices()) event.preventDefault();
  });

  /* ---------- events ---------- */

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('#login-submit');
    const password = $('#password').value;
    $('#login-error').textContent = '';
    if (!password) {
      $('#login-error').textContent = 'Enter the password.';
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
      $('#password').value = '';
      state.firstLoad = true;
      show('orders');
      api('/api/admin/session')
        .then((session) => ($('#storage-warning').hidden = !session.temporaryStorage))
        .catch(() => {});
    } catch (error) {
      $('#login-error').textContent =
        error.status === 401 ? 'That password is not right.' : error.message || 'Could not sign in.';
    } finally {
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  });

  $('#logout').addEventListener('click', async () => {
    try {
      await api('/api/admin/logout', { method: 'POST' });
    } catch {
      // Signing out locally is enough if the request fails.
    }
    state.orders = [];
    state.prices = null;
    state.photos = null;
    state.seen.clear();
    show('login');
  });

  $('#refresh').addEventListener('click', () => {
    if (state.view === 'prices') {
      if (hasUnsavedPrices() && !window.confirm('Refreshing will undo prices you have not saved. Continue?')) return;
      loadPrices();
    } else if (state.view === 'photos') {
      loadPhotos();
    } else {
      loadOrders();
    }
  });

  document.addEventListener('click', (event) => {
    const tab = event.target.closest('.a-tab');
    if (tab) {
      if (tab.dataset.eventFilter) {
        state.eventFilter = tab.dataset.eventFilter;
        renderEvents();
      } else {
        state.filter = tab.dataset.filter;
        render();
      }
      return;
    }
    const statusButton = event.target.closest('[data-set-status]');
    if (statusButton) {
      const number = statusButton.closest('.a-order').dataset.number;
      const next = statusButton.dataset.setStatus;
      if (next === 'cancelled' && !window.confirm(`Cancel order ${number}? The customer will see it as cancelled.`)) return;
      updateOrder(number, { status: next }, statusButton);
      return;
    }
    const payButton = event.target.closest('[data-set-payment]');
    if (payButton) {
      updateOrder(payButton.closest('.a-order').dataset.number, { paymentStatus: payButton.dataset.setPayment }, payButton);
    }
  });

  $('#search').addEventListener('input', (event) => {
    state.query = event.target.value.trim();
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (state.view === 'orders' || state.view === 'events')) loadOrders({ quiet: true });
  });

  /* ---------- boot ---------- */

  (async () => {
    try {
      const session = await api('/api/admin/session');
      $('#storage-warning').hidden = !session.temporaryStorage;
      if (!session.enabled) show('disabled');
      else show(session.authenticated ? 'orders' : 'login');
    } catch {
      $('#boot').textContent = 'Could not reach the server. Refresh to try again.';
    }
  })();
})();
