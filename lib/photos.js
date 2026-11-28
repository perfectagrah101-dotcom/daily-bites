'use strict';

// Product photos changed on the admin page.
//
// Uploaded images are saved as <sha256>.<ext> in an uploads folder (next to
// the orders file) and served from /uploads/. Which photos each product shows
// is kept in photos.json:
//   { products: { [productId]: { gallery?: [url, ...], variants?: { [variantId]: url } } } }
// `gallery` is the product's photos in order (the first is the main photo);
// `variants` replaces the photo shown for one size. Anything missing keeps
// the standard photo from catalog.js.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { products } = require('./catalog');

const MAX_PHOTOS = 8;
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
const UPLOAD_NAME_RE = /^[a-f0-9]{64}\.(jpg|png|webp)$/;
const UPLOAD_URL_RE = /^\/uploads\/([a-f0-9]{64}\.(?:jpg|png|webp))$/;

const UPLOAD_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const has = (object, key) =>
  Boolean(object) && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);

// Every photo that ships with the site, so they can be put back or reused.
const STANDARD_PHOTOS = new Set(
  products.flatMap((product) => [product.photo, ...product.variants.map((v) => v.photo)]).filter(Boolean)
);

const standardGallery = (product) => (product.photo ? [product.photo] : []);

// Works out the file type from the first bytes, never from what the browser claims.
function sniffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Uploads live on disk when a folder is given, otherwise in memory (tests).
function createUploadFiles(dir) {
  if (!dir) {
    const files = new Map();
    return {
      has: (name) => files.has(name),
      async write(name, buffer) {
        files.set(name, buffer);
      },
      async read(name) {
        return files.get(name) || null;
      },
      async remove(name) {
        files.delete(name);
      },
      list: () => [...files.keys()],
    };
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    has: (name) => fs.existsSync(path.join(dir, name)),
    async write(name, buffer) {
      const target = path.join(dir, name);
      if (fs.existsSync(target)) return;
      const tmp = `${target}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, buffer, { mode: 0o600 });
      await fs.promises.rename(tmp, target);
    },
    async read(name) {
      try {
        return await fs.promises.readFile(path.join(dir, name));
      } catch {
        return null;
      }
    },
    async remove(name) {
      await fs.promises.rm(path.join(dir, name), { force: true });
    },
    list: () => {
      try {
        return fs.readdirSync(dir).filter((name) => UPLOAD_NAME_RE.test(name));
      } catch {
        return [];
      }
    },
  };
}

/**
 * @param {object} options
 * @param {string|null} options.file        photos.json path (null keeps it in memory)
 * @param {string|null} options.uploadsDir  folder for uploaded images (null keeps them in memory)
 * @param {object} [options.backend]  somewhere else to keep them (e.g. Postgres):
 *   { uploads: {has, write, read, remove, list}, initial: object, save: async (overrides) => {} }
 */
function createPhotoService({ file = null, uploadsDir = null, backend = null } = {}) {
  const uploads = backend ? backend.uploads : createUploadFiles(uploadsDir);

  const isUsable = (url) => {
    if (typeof url !== 'string') return false;
    if (STANDARD_PHOTOS.has(url)) return true;
    const match = UPLOAD_URL_RE.exec(url);
    return Boolean(match) && uploads.has(match[1]);
  };

  // Drops anything unknown or whose file is gone (e.g. a host that wiped its disk).
  function sanitize(raw) {
    const clean = { products: {} };
    if (!raw || typeof raw !== 'object' || !raw.products || typeof raw.products !== 'object') return clean;
    for (const product of products) {
      if (!has(raw.products, product.id)) continue;
      const entry = raw.products[product.id] || {};
      const out = {};
      if (Array.isArray(entry.gallery)) {
        const gallery = [...new Set(entry.gallery.filter(isUsable))].slice(0, MAX_PHOTOS);
        if (gallery.length) out.gallery = gallery;
      }
      if (entry.variants && typeof entry.variants === 'object') {
        for (const variant of product.variants) {
          if (has(entry.variants, variant.id) && isUsable(entry.variants[variant.id])) {
            out.variants ||= {};
            out.variants[variant.id] = entry.variants[variant.id];
          }
        }
      }
      if (out.gallery && JSON.stringify(out.gallery) === JSON.stringify(standardGallery(product))) {
        delete out.gallery;
      }
      if (out.variants) {
        for (const variant of product.variants) {
          if (out.variants[variant.id] && out.variants[variant.id] === variant.photo) delete out.variants[variant.id];
        }
        if (!Object.keys(out.variants).length) delete out.variants;
      }
      if (Object.keys(out).length) clean.products[product.id] = out;
    }
    return clean;
  }

  let overrides = { products: {} };
  if (backend) {
    overrides = sanitize(backend.initial);
  } else if (file && fs.existsSync(file)) {
    try {
      overrides = sanitize(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      // A damaged file falls back to the standard photos rather than crashing.
    }
  }
  if (file && !backend) fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });

  let queue = Promise.resolve();
  const serial = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  async function persist(next) {
    if (backend) {
      await backend.save(next);
    } else if (file) {
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      await fs.promises.rename(tmp, file);
    }
    overrides = next;
  }

  // Deletes uploaded files that no product uses any more.
  async function collectGarbage() {
    const used = new Set();
    for (const entry of Object.values(overrides.products)) {
      for (const url of [...(entry.gallery || []), ...Object.values(entry.variants || {})]) {
        const match = UPLOAD_URL_RE.exec(url);
        if (match) used.add(match[1]);
      }
    }
    for (const name of uploads.list()) {
      if (used.has(name)) continue;
      try {
        await uploads.remove(name);
      } catch {
        // A leftover file is harmless; the next change will try again.
      }
    }
  }

  const galleryOf = (product) => overrides.products[product.id]?.gallery || standardGallery(product);

  /**
   * Applies one change to a product's photos. `url` must already be usable.
   * Returns { error } when the change is not allowed.
   */
  function change(product, request) {
    const current = overrides.products[product.id] || {};
    const entry = {
      gallery: [...galleryOf(product)],
      variants: { ...(current.variants || {}) },
    };
    const index = Number(request.index);
    const validIndex = Number.isInteger(index) && index >= 0 && index < entry.gallery.length;

    switch (request.action) {
      case 'add':
        if (entry.gallery.length >= MAX_PHOTOS) return { error: `A product can have up to ${MAX_PHOTOS} photos.` };
        if (entry.gallery.includes(request.url)) return { error: 'That photo is already there.' };
        entry.gallery.push(request.url);
        break;
      case 'replace':
        if (!validIndex) return { error: 'That photo is no longer there. Refresh and try again.' };
        entry.gallery[index] = request.url;
        entry.gallery = [...new Set(entry.gallery)];
        break;
      case 'remove':
        if (!validIndex) return { error: 'That photo is no longer there. Refresh and try again.' };
        if (entry.gallery.length === 1) return { error: 'A product needs at least one photo. Replace it instead.' };
        entry.gallery.splice(index, 1);
        break;
      case 'main':
        if (!validIndex) return { error: 'That photo is no longer there. Refresh and try again.' };
        entry.gallery.unshift(...entry.gallery.splice(index, 1));
        break;
      case 'variant': {
        const variant = product.variants.find((v) => v.id === request.variantId);
        if (!variant || !variant.photo) return { error: 'That size does not have its own photo.' };
        entry.variants[variant.id] = request.url;
        break;
      }
      case 'variant-reset': {
        const variant = product.variants.find((v) => v.id === request.variantId);
        if (!variant) return { error: 'Unknown size.' };
        delete entry.variants[variant.id];
        break;
      }
      case 'reset':
        entry.gallery = standardGallery(product);
        entry.variants = {};
        break;
      default:
        return { error: 'Unknown photo action.' };
    }

    return { next: sanitize({ products: { ...overrides.products, [product.id]: entry } }) };
  }

  return {
    MAX_PHOTOS,
    MAX_UPLOAD_BYTES,
    get: () => overrides,

    /** Saves image bytes and applies `request` (add / replace / variant) with the new photo. */
    upload(productId, buffer, request) {
      return serial(async () => {
        const product = products.find((p) => p.id === productId);
        if (!product) return { status: 404, error: 'Unknown product.' };
        const ext = sniffImage(buffer);
        if (!ext) return { status: 415, error: 'Use a JPG, PNG or WebP photo.' };
        if (!['add', 'replace', 'variant'].includes(request.action)) {
          return { status: 400, error: 'Unknown photo action.' };
        }
        const name = `${crypto.createHash('sha256').update(buffer).digest('hex')}.${ext}`;
        await uploads.write(name, buffer);
        const result = change(product, { ...request, url: `/uploads/${name}` });
        if (result.error) {
          await collectGarbage();
          return { status: 400, error: result.error };
        }
        await persist(result.next);
        await collectGarbage();
        return { status: 200 };
      });
    },

    /** remove / main / variant-reset / reset — no new file. */
    update(productId, request) {
      return serial(async () => {
        const product = products.find((p) => p.id === productId);
        if (!product) return { status: 404, error: 'Unknown product.' };
        if (!['remove', 'main', 'variant-reset', 'reset'].includes(request.action)) {
          return { status: 400, error: 'Unknown photo action.' };
        }
        const result = change(product, request);
        if (result.error) return { status: 400, error: result.error };
        await persist(result.next);
        await collectGarbage();
        return { status: 200 };
      });
    },

    /** Returns { body, type } for /uploads/<name>, or null. */
    async readUpload(name) {
      if (!UPLOAD_NAME_RE.test(name)) return null;
      const body = await uploads.read(name);
      if (!body) return null;
      return { body, type: UPLOAD_TYPES[name.split('.').pop()] };
    },

    /** What the admin page shows for every product. */
    list() {
      return products.map((product) => {
        const entry = overrides.products[product.id] || {};
        const gallery = galleryOf(product);
        return {
          id: product.id,
          name: product.name,
          category: product.category,
          photoFit: product.photoFit || '',
          photos: gallery.map((url) => ({ url, uploaded: url.startsWith('/uploads/') })),
          changed: Boolean(entry.gallery || entry.variants),
          variants: product.variants
            .filter((variant) => variant.photo)
            .map((variant) => ({
              id: variant.id,
              label: variant.label,
              photo: entry.variants?.[variant.id] || variant.photo,
              changed: Boolean(entry.variants?.[variant.id]),
            })),
        };
      });
    },
  };
}

module.exports = { createPhotoService, sniffImage, MAX_PHOTOS, MAX_UPLOAD_BYTES };
