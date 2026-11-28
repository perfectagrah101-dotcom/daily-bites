'use strict';

const fs = require('node:fs');
const path = require('node:path');

const VIEWS_DIR = path.resolve(__dirname, '..', 'views');

// Clean URL -> page file in views/pages.
const ROUTES = {
  '/': 'home',
  '/shop': 'shop',
  '/catering': 'catering',
  '/about': 'about',
  '/faq': 'faq',
  '/checkout': 'checkout',
};

// Old single-page anchors and file names that should land on the new pages.
const REDIRECTS = {
  '/index.html': '/',
  '/home': '/',
  '/story': '/about',
  '/our-story': '/about',
  '/faqs': '/faq',
  '/cart': '/checkout',
};

const META_RE = /^<!--page (\{.*?\}) -->\n?/;

function escapeAttr(value) {
  return String(value)
    .replace(/&(?![a-z]+;|#\d+;)/gi, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function render(layout, name, source, publicUrl) {
  const match = META_RE.exec(source);
  if (!match) throw new Error(`views/pages/${name}.html is missing its <!--page {...} --> header`);
  const meta = JSON.parse(match[1]);
  const content = source.slice(match[0].length);
  const route = Object.keys(ROUTES).find((key) => ROUTES[key] === name) || '/';
  const canonical = `${publicUrl.replace(/\/$/, '')}${route}`;

  let html = layout
    .replaceAll('{{title}}', escapeAttr(meta.title))
    .replaceAll('{{description}}', escapeAttr(meta.description))
    .replaceAll('{{canonical}}', escapeAttr(canonical))
    .replace('{{page}}', escapeAttr(name))
    .replace('{{content}}', () => content);

  if (/^https?:\/\//.test(publicUrl)) {
    const image = `${publicUrl.replace(/\/$/, '')}/img/logo-share.jpg`;
    html = html.replace(
      '<meta property="og:url"',
      `<meta property="og:image" content="${escapeAttr(image)}">\n  <meta property="og:image:width" content="600">\n  <meta property="og:image:height" content="600">\n  <meta property="og:url"`
    );
  }
  if (meta.robots) {
    html = html.replace('</title>', `</title>\n  <meta name="robots" content="${escapeAttr(meta.robots)}">`);
  }
  if (meta.nav) {
    html = html.split(`data-nav="${meta.nav}"`).join(`data-nav="${meta.nav}" aria-current="page"`);
  }
  return Buffer.from(html, 'utf8');
}

/**
 * Builds every page from views/layout.html plus views/pages/<name>.html.
 * Pages are rendered once and cached unless `cache` is false (handy while editing).
 */
function createPages({ dir = VIEWS_DIR, publicUrl = '', cache = true } = {}) {
  let rendered = null;

  function build() {
    const layout = fs.readFileSync(path.join(dir, 'layout.html'), 'utf8');
    const out = new Map();
    for (const name of [...Object.values(ROUTES), '404']) {
      const source = fs.readFileSync(path.join(dir, 'pages', `${name}.html`), 'utf8');
      out.set(name, render(layout, name, source, publicUrl));
    }
    return out;
  }

  function all() {
    if (!cache) return build();
    if (!rendered) rendered = build();
    return rendered;
  }

  if (cache) all(); // Fail fast at startup if a page is broken.

  return {
    routeFor(pathname) {
      return Object.prototype.hasOwnProperty.call(ROUTES, pathname) ? ROUTES[pathname] : null;
    },
    redirectFor(pathname) {
      if (Object.prototype.hasOwnProperty.call(REDIRECTS, pathname)) return REDIRECTS[pathname];
      // "/shop/" -> "/shop"
      if (pathname.length > 1 && pathname.endsWith('/')) {
        const trimmed = pathname.replace(/\/+$/, '');
        if (Object.prototype.hasOwnProperty.call(ROUTES, trimmed)) return trimmed;
      }
      // "/shop.html" -> "/shop"
      if (pathname.endsWith('.html')) {
        const bare = pathname.slice(0, -5);
        if (Object.prototype.hasOwnProperty.call(ROUTES, bare) && bare !== '/') return bare;
      }
      return null;
    },
    get(name) {
      return all().get(name) || null;
    },
  };
}

module.exports = { createPages, ROUTES };
