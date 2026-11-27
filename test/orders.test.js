'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrderService, ORDER_RE } = require('../lib/orders');
const { createMemoryStore } = require('../lib/store');

const NOW = new Date('2026-11-23T10:00:00Z');
const SECRET = 'test-secret-that-is-long-enough';

function makePayload(overrides = {}) {
  return {
    items: [
      { kind: 'product', productId: 'plantain-chips', variantId: 'medium', quantity: 2, price: 1 },
    ],
    customer: {
      firstName: 'Ama',
      lastName: 'Mensah',
      email: 'Ama@Example.com',
      phone: '024 123 4567',
    },
    delivery: {
      zoneId: 'osu-labone',
      address: '12 Oxford Street, Osu',
      city: 'Accra',
      landmark: 'Near Koala',
      notes: 'Ring the bell twice',
      preferredDate: '2026-11-25',
    },
    payment: {
      method: 'card',
      card: {
        number: '4242 4242 4242 4242',
        name: 'Ama Mensah',
        expiry: '12/30',
        cvc: '123',
      },
    },
    acceptTerms: true,
    idempotencyKey: 'test-key-0001',
    ...overrides,
  };
}

function makeService() {
  const store = createMemoryStore();
  const orders = createOrderService({ store, secret: SECRET, now: () => NOW });
  return { store, orders };
}

test('places a valid card order and stores only non-sensitive card data', async () => {
  const { store, orders } = makeService();
  const result = await orders.place(makePayload());

  assert.match(result.order.number, ORDER_RE);
  assert.equal(result.replay, false);
  assert.equal(result.order.payment.method, 'card');
  assert.equal(result.order.payment.brand, 'Visa');
  assert.equal(result.order.payment.last4, '4242');
  assert.equal(result.order.payment.status, 'paid');
  assert.equal(result.order.totals.total, 7000);
  assert.equal(result.order.customer.email, 'ama@example.com');
  assert.equal(result.order.customer.phone, '0241234567');
  assert.equal(store.size, 1);

  const persisted = JSON.stringify(store.all()[0]);
  assert.equal(persisted.includes('4242424242424242'), false);
  assert.equal(persisted.includes('"cvc"'), false);
  assert.equal(result.order.idempotencyKey, undefined);
});

test('is idempotent for retried requests', async () => {
  const { store, orders } = makeService();
  const first = await orders.place(makePayload());
  const second = await orders.place(makePayload());

  assert.equal(second.order.number, first.order.number);
  assert.equal(second.replay, true);
  assert.equal(store.size, 1);
  assert.equal(second.token, first.token);
});

test('server ignores client-supplied prices', async () => {
  const { orders } = makeService();
  const result = await orders.place(
    makePayload({
      items: [
        { kind: 'product', productId: 'plantain-chips', variantId: 'medium', quantity: 2, price: 1 },
      ],
    })
  );
  assert.equal(result.order.items[0].unitPrice, 2500);
  assert.equal(result.order.totals.subtotal, 5000);
});

test('rejects invalid variants, quantities and missing items', async () => {
  const { orders } = makeService();

  await assert.rejects(
    orders.place(
      makePayload({
        items: [{ kind: 'product', productId: 'plantain-chips', variantId: 'gigantic', quantity: 1 }],
      })
    ),
    (error) => error.status === 400 && Boolean(error.fields['items.0'])
  );

  await assert.rejects(
    orders.place(
      makePayload({
        items: [{ kind: 'product', productId: 'plantain-chips', variantId: 'small', quantity: 1.5 }],
      })
    ),
    (error) => error.status === 400 && Boolean(error.fields['items.0'])
  );

  await assert.rejects(
    orders.place(makePayload({ items: [] })),
    (error) => error.status === 400 && Boolean(error.fields.items)
  );
});

test('rejects bad card numbers, expiry and missing consent', async () => {
  const { orders } = makeService();

  await assert.rejects(
    orders.place(
      makePayload({
        payment: {
          method: 'card',
          card: { number: '4242 4242 4242 4241', name: 'Ama Mensah', expiry: '12/30', cvc: '123' },
        },
        idempotencyKey: 'test-key-0002',
      })
    ),
    (error) => Boolean(error.fields['payment.card.number'])
  );

  await assert.rejects(
    orders.place(
      makePayload({
        payment: {
          method: 'card',
          card: { number: '4242 4242 4242 4242', name: 'Ama Mensah', expiry: '01/20', cvc: '123' },
        },
        idempotencyKey: 'test-key-0003',
      })
    ),
    (error) => Boolean(error.fields['payment.card.expiry'])
  );

  await assert.rejects(
    orders.place(makePayload({ acceptTerms: false, idempotencyKey: 'test-key-0004' })),
    (error) => Boolean(error.fields.acceptTerms)
  );
});

test('rejects invalid contact and delivery details', async () => {
  const { orders } = makeService();
  await assert.rejects(
    orders.place(
      makePayload({
        customer: { firstName: '', lastName: 'Mensah', email: 'not-an-email', phone: '123' },
        delivery: { zoneId: 'nowhere', address: 'x', city: '' },
        idempotencyKey: 'test-key-0005',
      })
    ),
    (error) => {
      assert.ok(error.fields['customer.firstName']);
      assert.ok(error.fields['customer.email']);
      assert.ok(error.fields['customer.phone']);
      assert.ok(error.fields['delivery.zoneId']);
      assert.ok(error.fields['delivery.address']);
      assert.ok(error.fields['delivery.city']);
      return true;
    }
  );
});

test('pay-on-delivery orders are due on arrival', async () => {
  const { orders } = makeService();
  const result = await orders.place(
    makePayload({
      payment: { method: 'delivery' },
      idempotencyKey: 'test-key-0006',
    })
  );
  assert.equal(result.order.payment.method, 'delivery');
  assert.equal(result.order.paymentStatus, 'due_on_delivery');
  assert.equal(result.order.totals.total, 7000);
});

test('catering orders apply volume discounts and validate dates', async () => {
  const { orders } = makeService();
  const result = await orders.place(
    makePayload({
      items: [
        {
          kind: 'catering',
          packageId: 'celebration',
          guests: 250,
          eventDate: '2026-12-10',
          eventName: 'Mensah wedding',
        },
      ],
      payment: { method: 'delivery' },
      idempotencyKey: 'test-key-0007',
    })
  );

  assert.equal(result.order.items[0].discountPercent, 8);
  assert.equal(result.order.items[0].base, 950000);
  assert.equal(result.order.items[0].discount, 76000);
  assert.equal(result.order.totals.discount, 76000);
  assert.equal(result.order.totals.total, 874000);

  await assert.rejects(
    orders.place(
      makePayload({
        items: [
          {
            kind: 'catering',
            packageId: 'celebration',
            guests: 250,
            eventDate: '2026-11-24',
          },
        ],
        idempotencyKey: 'test-key-0008',
      })
    ),
    (error) => Boolean(error.fields['items.0.eventDate'])
  );
});

test('lookup requires the order email or a matching token', async () => {
  const { orders } = makeService();
  const placed = await orders.place(makePayload());

  const byEmail = orders.lookup({ number: placed.order.number, email: 'AMA@example.com' });
  assert.ok(byEmail);
  assert.equal(byEmail.order.number, placed.order.number);

  const byToken = orders.lookup({ number: placed.order.number, token: placed.token });
  assert.ok(byToken);

  assert.equal(orders.lookup({ number: placed.order.number, email: 'nope@example.com' }), null);
  assert.equal(orders.lookup({ number: placed.order.number, token: 'wrong-token' }), null);
  assert.equal(orders.lookup({ number: 'BSN-00000000', email: 'ama@example.com' }), null);
  assert.equal(orders.lookup({ number: 'bad', email: 'ama@example.com' }), null);
});
