'use strict';

const fs = require('node:fs');
const path = require('node:path');

function hydrate(orders, idem, file) {
  if (!fs.existsSync(file)) return;
  const contents = fs.readFileSync(file, 'utf8');
  for (const line of contents.split('\n')) {
    if (!line.trim()) continue;
    try {
      const order = JSON.parse(line);
      if (!order || typeof order.number !== 'string') continue;
      orders.set(order.number, order);
      if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
    } catch {
      // A partial line from a crash should not stop the store from booting.
    }
  }
}

function createFileStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const orders = new Map();
  const idem = new Map();
  hydrate(orders, idem, file);

  let writeQueue = Promise.resolve();

  return {
    async save(order) {
      const operation = writeQueue.then(async () => {
        await fs.promises.appendFile(file, `${JSON.stringify(order)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
        orders.set(order.number, order);
        if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
      });
      writeQueue = operation.catch(() => {});
      return operation;
    },
    get(number) {
      return orders.get(number) || null;
    },
    findByIdempotency(key) {
      const number = idem.get(key);
      return number ? orders.get(number) || null : null;
    },
    all() {
      return [...orders.values()];
    },
    get size() {
      return orders.size;
    },
  };
}

function createMemoryStore() {
  const orders = new Map();
  const idem = new Map();
  return {
    async save(order) {
      orders.set(order.number, order);
      if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
    },
    get(number) {
      return orders.get(number) || null;
    },
    findByIdempotency(key) {
      const number = idem.get(key);
      return number ? orders.get(number) || null : null;
    },
    all() {
      return [...orders.values()];
    },
    get size() {
      return orders.size;
    },
  };
}

module.exports = { createFileStore, createMemoryStore };
