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

  const state = { orders: [], filter: 'active', query: '', seen: new Set(), firstLoad: true, timer: 0 };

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
    for (const name of ['disabled', 'login', 'orders']) $(`#view-${name}`).hidden = name !== view;
    $('#header-actions').hidden = view !== 'orders';
    clearInterval(state.timer);
    if (view === 'orders') {
      loadOrders({ quiet: true });
      state.timer = setInterval(() => {
        if (!document.hidden) loadOrders({ quiet: true });
      }, REFRESH_MS);
    }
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

  function orderCard(order) {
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
            <h3>Delivery</h3>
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
    document.title = `${waiting ? `(${waiting}) ` : ''}Orders — The Daily Bites & Sips admin`;
  }

  async function loadOrders({ quiet = false } = {}) {
    try {
      const data = await api('/api/admin/orders');
      const fresh = data.orders || [];
      const newOnes = state.firstLoad ? [] : fresh.filter((o) => !state.seen.has(o.number));
      state.orders = fresh;
      render();
      for (const order of fresh) state.seen.add(order.number);
      state.firstLoad = false;
      $('#orders-error').textContent = '';
      $('#updated-at').textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · refreshes every 30 s`;
      if (newOnes.length) toast(`${newOnes.length} new order${newOnes.length > 1 ? 's' : ''}!`, 'new');
      else if (!quiet) toast('Orders up to date');
    } catch (error) {
      if (error.message === 'signed_out') return;
      $('#orders-error').textContent = 'Could not load orders. Check your connection; retrying automatically.';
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
      render();
      toast(`${order.number} updated`);
    } catch (error) {
      if (error.message === 'signed_out') return;
      $$('button', card).forEach((b) => (b.disabled = false));
      toast(error.message || 'Could not update the order.', 'error');
    }
  }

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
    state.seen.clear();
    show('login');
  });

  $('#refresh').addEventListener('click', () => loadOrders());

  document.addEventListener('click', (event) => {
    const tab = event.target.closest('.a-tab');
    if (tab) {
      state.filter = tab.dataset.filter;
      render();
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
    if (!document.hidden && !$('#view-orders').hidden) loadOrders({ quiet: true });
  });

  /* ---------- boot ---------- */

  (async () => {
    try {
      const session = await api('/api/admin/session');
      if (!session.enabled) show('disabled');
      else show(session.authenticated ? 'orders' : 'login');
    } catch {
      $('#boot').textContent = 'Could not reach the server. Refresh to try again.';
    }
  })();
})();
