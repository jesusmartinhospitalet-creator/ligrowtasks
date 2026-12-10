/**
 * Catálogo de cada proveedor sincronizado desde su web.
 *
 * Lee la página principal y las secciones del menú, y saca de cada página los productos que publica
 * (datos estructurados JSON-LD, metadatos de producto y fichas de producto con precio visible).
 * Solo se ve lo público: los precios de distribuidor que están detrás de un login no se pueden leer;
 * esas ventajas se anotan en la ficha del proveedor.
 */
const cheerio = require('cheerio');
const supabase = require('../config/database');
const { fetchHtml } = require('./link-preview.service');

class CatalogError extends Error {
  constructor(status, message) { super(message); this.name = 'CatalogError'; this.status = status; }
}

const MAX_PRODUCTS = 300;
const MAX_SECTIONS = 80;
const MAX_PAGES = 14;
const CONCURRENCY = 3;
const DEADLINE_MS = 40000;

const clean = (s, max = 300) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

function absUrl(href, base) {
  try {
    const u = new URL(String(href || '').trim(), base);
    if (!/^https?:$/.test(u.protocol)) return '';
    u.hash = '';
    return u.toString();
  } catch (e) { return ''; }
}

const rootHost = (host) => String(host || '').toLowerCase().replace(/^www\./, '');
const sameSite = (url, base) => { try { return rootHost(new URL(url).hostname) === rootHost(new URL(base).hostname); } catch (e) { return false; } };

// ── Precios ────────────────────────────────────────────────────────────────────────────────────────────
function toNumber(raw) {
  let s = String(raw || '').replace(/\s/g, '');
  if (!s) return null;
  const hasComma = s.includes(','), hasDot = s.includes('.');
  if (hasComma && hasDot) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (hasComma) {
    s = s.replace(',', '.');
  } else if (hasDot && /\.\d{3}$/.test(s) && s.indexOf('.') === s.lastIndexOf('.') && s.length > 4) {
    s = s.replace('.', '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const NUM = '\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';
const PRICE_RE = new RegExp('(?:(desde|a partir de|from)\\s*)?(?:(' + NUM + ')\\s*(?:€|eur\\b)|€\\s*(' + NUM + '))', 'i');

function priceFrom(text) {
  const m = PRICE_RE.exec(String(text || ''));
  if (!m) return { price: null, priceText: '' };
  const value = toNumber(m[2] || m[3]);
  if (value === null) return { price: null, priceText: '' };
  const shown = (m[1] ? m[1].toLowerCase() + ' ' : '') + String(m[2] || m[3]).trim() + ' €';
  return { price: value, priceText: shown.replace(/^from /, 'desde ') };
}

const CURRENCY = { EUR: '€', USD: '$', GBP: '£' };
function formatPrice(value, currency) {
  const n = toNumber(String(value).replace(',', '.'));
  if (n === null) return { price: null, priceText: '' };
  const txt = n.toFixed(2).replace('.', ',').replace(/,00$/, '');
  return { price: n, priceText: txt + ' ' + (CURRENCY[String(currency || 'EUR').toUpperCase()] || currency || '€') };
}

// ── Datos estructurados (JSON-LD) ───────────────────────────────────────────────────────────────────
function imageOf(value, base) {
  if (!value) return '';
  if (Array.isArray(value)) return imageOf(value[0], base);
  if (typeof value === 'object') return imageOf(value.url || value.contentUrl, base);
  return absUrl(value, base);
}

function productFromLd(node, base) {
  const offers = [].concat(node.offers || [])[0] || {};
  const spec = [].concat(offers.priceSpecification || [])[0] || {};
  const raw = offers.price != null ? offers.price : offers.lowPrice != null ? offers.lowPrice : spec.price;
  const { price, priceText } = raw != null && raw !== '' ? formatPrice(raw, offers.priceCurrency || spec.priceCurrency) : { price: null, priceText: '' };
  return {
    name: clean(node.name, 300),
    url: absUrl(node.url || offers.url, base),
    image: imageOf(node.image, base),
    price,
    priceText: price !== null && offers.lowPrice != null && offers.price == null ? 'desde ' + priceText : priceText
  };
}

function productsFromJsonLd($, base) {
  const found = [];
  const walk = (node, depth) => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
    if (typeof node !== 'object') return;
    const types = [].concat(node['@type'] || []).map(String);
    if (types.includes('Product') || types.includes('ProductModel')) found.push(productFromLd(node, base));
    if (types.includes('ItemList') && Array.isArray(node.itemListElement)) {
      node.itemListElement.forEach((el) => {
        const item = el && typeof el === 'object' && el.item && typeof el.item === 'object' ? el.item : el;
        if (!item || typeof item !== 'object') return;
        const t = [].concat(item['@type'] || []).map(String);
        if (t.includes('Product')) found.push(productFromLd(item, base));
        else if (item.name && (item.url || el.url)) found.push({ name: clean(item.name), url: absUrl(item.url || el.url, base), image: imageOf(item.image, base), price: null, priceText: '' });
      });
    }
    ['@graph', 'mainEntity', 'hasPart', 'about'].forEach((k) => { if (node[k]) walk(node[k], depth + 1); });
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try { walk(JSON.parse($(el).contents().text() || $(el).html() || ''), 0); } catch (e) { /* JSON-LD mal formado: se ignora */ }
  });
  return found;
}

function productFromMeta($, base) {
  const meta = (k) => clean($('meta[property="' + k + '"], meta[name="' + k + '"]').first().attr('content'));
  const type = meta('og:type').toLowerCase();
  const amount = meta('product:price:amount') || meta('og:price:amount');
  if (!/product/.test(type) && !amount) return null;
  const name = meta('og:title') || clean($('h1').first().text());
  if (!name) return null;
  const { price, priceText } = amount ? formatPrice(amount, meta('product:price:currency') || meta('og:price:currency')) : { price: null, priceText: '' };
  return { name, url: absUrl(meta('og:url') || base, base), image: absUrl(meta('og:image'), base), price, priceText };
}

// ── Fichas de producto en listados ───────────────────────────────────────────────────────────────────
const CARD_SELECTOR = [
  '[itemtype*="schema.org/Product"]', 'li.product', '.product', '.product-item', '.product-card', '.product-miniature',
  '.product-grid-item', '.product-box', '.product-thumb', '.productItem', '[class*="product-list"] li', '[class*="products"] > li',
  '[class*="products"] > div', '[data-product-id]', '[data-product]'
].join(',');

function imgOf($el, base) {
  const img = $el.find('img').first();
  if (!img.length) return '';
  const srcset = img.attr('data-srcset') || img.attr('srcset');
  const first = srcset ? String(srcset).split(',')[0].trim().split(/\s+/)[0] : '';
  return absUrl(img.attr('data-src') || img.attr('data-lazy-src') || img.attr('data-original') || img.attr('src') || first, base);
}

function cardsFromHtml($, base) {
  const out = [];
  const seen = new Set();
  $(CARD_SELECTOR).each((_, el) => {
    if (out.length > MAX_PRODUCTS * 2) return false;
    const $el = $(el);
    if ($el.find(CARD_SELECTOR).length > 3) return; // contenedor de la lista entera, no una ficha
    const link = $el.is('a[href]') ? $el : $el.find('a[href]').first();
    const url = absUrl(link.attr('href'), base);
    if (!url || seen.has(url)) return;
    const titleEl = $el.find('[class*="title"], [class*="name"], h2, h3, h4').first();
    const name = clean(titleEl.text() || link.attr('title') || $el.find('img').first().attr('alt') || link.text(), 200);
    if (name.length < 3) return;
    const priceEl = $el.find('[class*="price"], [itemprop="price"]').first();
    const priceSource = priceEl.length ? (priceEl.attr('content') || priceEl.text()) : $el.text().slice(0, 600);
    const { price, priceText } = priceFrom(priceSource);
    const image = imgOf($el, base);
    if (price === null && !image) return;
    seen.add(url);
    out.push({ name, url, image, price, priceText });
  });
  return out;
}

/** Productos de una página: JSON-LD primero, después metadatos y fichas del listado. */
function extractProducts($, base) {
  const all = [...productsFromJsonLd($, base)];
  const meta = productFromMeta($, base);
  if (meta) all.push(meta);
  all.push(...cardsFromHtml($, base));
  const byKey = new Map();
  for (const p of all) {
    if (!p.name || p.name.length < 2) continue;
    const key = p.url || p.name.toLowerCase();
    const prev = byKey.get(key);
    // Si un mismo producto sale de varias fuentes, se queda con la que trae más datos
    if (!prev || (!prev.price && p.price) || (!prev.image && p.image)) byKey.set(key, { ...prev, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v !== null)) });
  }
  return [...byKey.values()];
}

// ── Secciones del menú ───────────────────────────────────────────────────────────────────────────────
const SKIP_LINK = /cart|carrito|cesta|checkout|cuenta|account|login|registr|contact|aviso|legal|privacidad|cookies|condiciones|politica|política|envios|envíos|devoluc|faq|ayuda|blog|noticias|quienes|quiénes|sobre-|sobre nosotros|nosotros|empresa|wishlist|favoritos|buscar|search|idioma|facebook|instagram|twitter|youtube|linkedin|whatsapp|pinterest|tiktok|newsletter|mapa|sitemap|trabaja|ofertas de empleo/i;

function extractSections($, base) {
  const sections = new Map();
  const push = (a) => {
    const $a = $(a);
    const name = clean($a.text(), 80);
    const url = absUrl($a.attr('href'), base);
    if (name.length < 3 || name.length > 60 || !url || !sameSite(url, base)) return;
    if (SKIP_LINK.test(name) || SKIP_LINK.test(new URL(url).pathname)) return;
    if (new URL(url).pathname === '/' || url === base) return;
    if (!sections.has(url)) sections.set(url, { name, url });
  };
  const roots = $('nav, header, [role="navigation"], [class*="menu"], [id*="menu"], [class*="navbar"]');
  roots.find('a[href]').each((_, a) => push(a));
  if (!sections.size) $('a[href]').slice(0, 120).each((_, a) => push(a));
  // El mismo texto con distinta URL (versión móvil del menú) solo cuenta una vez
  const byName = new Map();
  for (const s of sections.values()) if (!byName.has(s.name.toLowerCase())) byName.set(s.name.toLowerCase(), s);
  return [...byName.values()].slice(0, MAX_SECTIONS);
}

// ── Rastreo ────────────────────────────────────────────────────────────────────────────────────────────
async function crawl(website, { fetcher = fetchHtml, now = Date.now } = {}) {
  const started = now();
  const home = await fetcher(website);
  const base = home.url || website;
  const $home = cheerio.load(home.html || '');
  const products = new Map();
  const addProducts = (list, section) => {
    for (const p of list) {
      if (products.size >= MAX_PRODUCTS) return;
      const key = p.url || p.name.toLowerCase();
      if (!products.has(key)) products.set(key, { ...p, section: section || '' });
    }
  };
  addProducts(extractProducts($home, base), '');
  const sections = extractSections($home, base);
  const queue = sections.slice(0, MAX_PAGES - 1);
  let pages = 1;
  const notes = [];
  const worker = async () => {
    while (queue.length && now() - started < DEADLINE_MS && products.size < MAX_PRODUCTS) {
      const s = queue.shift();
      try {
        const page = await fetcher(s.url);
        pages += 1;
        addProducts(extractProducts(cheerio.load(page.html || ''), page.url || s.url), s.name);
      } catch (e) { notes.push(s.name + ': ' + e.message); }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { base, products: [...products.values()], sections, pages, notes };
}

function statusText(result) {
  const p = result.products.length, s = result.sections.length;
  if (p) return p + ' productos y ' + s + ' secciones leídos de ' + result.pages + ' páginas';
  if (s) return 'Solo se han podido leer las secciones del menú (' + s + '). La web probablemente carga los productos con JavaScript o los muestra solo con sesión iniciada.';
  return 'No se ha podido leer ningún producto ni sección. La web puede cargar el contenido con JavaScript o bloquear lectores automáticos.';
}

// ── Base de datos ──────────────────────────────────────────────────────────────────────────────────────
const dbReady = () => Boolean(supabase && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);
const missingStorage = (error) => error && (/42P01|42703|PGRST20[0-9]|schema cache|does not exist|Could not find/i.test(String(error.code || '') + ' ' + String(error.message || '')));
const MIGRATION_HINT = 'Falta preparar la base de datos: ejecuta database/migrations/20261211_supplier_catalog.sql en el SQL Editor de Supabase.';

function mapItem(r) {
  return {
    supplierId: r.supplier_id, kind: r.kind, name: r.name, url: r.url || '', image: r.image || '',
    price: r.price == null ? null : Number(r.price), priceText: r.price_text || '', section: r.section || ''
  };
}

async function listCatalogItems() {
  if (!dbReady()) return { items: [], ready: false };
  const items = [];
  for (let page = 0; page < 6; page += 1) {
    const { data, error } = await supabase.from('supplier_catalog_items')
      .select('supplier_id, kind, name, url, image, price, price_text, section, position')
      .order('supplier_id').order('kind').order('position')
      .range(page * 1000, page * 1000 + 999);
    if (error) {
      if (missingStorage(error)) return { items: [], ready: false };
      throw error;
    }
    items.push(...(data || []).map(mapItem));
    if (!data || data.length < 1000) break;
  }
  return { items, ready: true };
}

async function syncSupplierCatalog(supplierId, { fetcher } = {}) {
  if (!dbReady()) throw new CatalogError(503, 'El servidor no tiene Supabase configurado, así que no se puede guardar el catálogo.');
  const { data: supplier, error } = await supabase.from('suppliers').select('id, name, website').eq('id', supplierId).maybeSingle();
  if (error) throw error;
  if (!supplier) throw new CatalogError(404, 'Proveedor no encontrado.');
  const website = clean(supplier.website, 500);
  if (!website) throw new CatalogError(400, 'Este proveedor no tiene web. Añádela en su ficha (Editar) y vuelve a sincronizar.');
  const url = /^https?:\/\//i.test(website) ? website : 'https://' + website;

  let result;
  try {
    result = await crawl(url, { fetcher });
  } catch (e) {
    const message = 'No se ha podido abrir la web (' + e.message + ')';
    await supabase.from('suppliers').update({ catalog_status: message }).eq('id', supplierId);
    throw new CatalogError(502, message + '.');
  }

  const syncedAt = new Date().toISOString();
  const rows = [
    ...result.products.map((p, i) => ({ supplier_id: supplierId, kind: 'product', name: clean(p.name, 300), url: p.url || '', image: p.image || '', price: p.price, price_text: p.priceText || '', section: clean(p.section, 120), position: i, synced_at: syncedAt })),
    ...result.sections.map((s, i) => ({ supplier_id: supplierId, kind: 'section', name: clean(s.name, 300), url: s.url, image: '', price: null, price_text: '', section: '', position: i, synced_at: syncedAt }))
  ];
  const status = statusText(result);

  if (rows.length) {
    const del = await supabase.from('supplier_catalog_items').delete().eq('supplier_id', supplierId);
    if (del.error) { if (missingStorage(del.error)) throw new CatalogError(503, MIGRATION_HINT); throw del.error; }
    for (let i = 0; i < rows.length; i += 100) {
      const ins = await supabase.from('supplier_catalog_items').insert(rows.slice(i, i + 100));
      if (ins.error) { if (missingStorage(ins.error)) throw new CatalogError(503, MIGRATION_HINT); throw ins.error; }
    }
  }
  const upd = await supabase.from('suppliers').update({ catalog_synced_at: syncedAt, catalog_status: status }).eq('id', supplierId);
  if (upd.error && missingStorage(upd.error)) throw new CatalogError(503, MIGRATION_HINT);
  return { supplierId, syncedAt, status, products: result.products.length, sections: result.sections.length, pages: result.pages, notes: result.notes.slice(0, 5) };
}

async function clearCatalog(supplierId) {
  if (!dbReady()) throw new CatalogError(503, 'El servidor no tiene Supabase configurado.');
  const del = await supabase.from('supplier_catalog_items').delete().eq('supplier_id', supplierId);
  if (del.error) { if (missingStorage(del.error)) throw new CatalogError(503, MIGRATION_HINT); throw del.error; }
  await supabase.from('suppliers').update({ catalog_synced_at: null, catalog_status: '' }).eq('id', supplierId);
}

module.exports = { CatalogError, extractProducts, extractSections, crawl, priceFrom, toNumber, syncSupplierCatalog, listCatalogItems, clearCatalog, statusText };
