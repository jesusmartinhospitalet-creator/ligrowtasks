const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL = 'http://fake';
process.env.SUPABASE_SERVICE_KEY = 'k';

const cheerio = require('cheerio');
const catalog = require('../src/services/catalog.service');

const HOME = `<html><body>
  <header><nav>
    <a href="/tarjetas-visita">Tarjetas de visita</a>
    <a href="/flyers">Flyers y folletos</a>
    <a href="/cintas">Cintas satinadas</a>
    <a href="/contacto">Contacto</a>
    <a href="/carrito">Carrito</a>
    <a href="https://facebook.com/x">Facebook</a>
    <a href="https://otra-web.com/tarjetas">Otra web</a>
  </nav></header></body></html>`;

const TARJETAS = `<html><head><script type="application/ld+json">
  {"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Tarjetas de visita 85x55","image":["/img/t1.jpg"],"url":"/tarjetas-visita/85x55",
   "offers":{"@type":"Offer","price":"9.90","priceCurrency":"EUR"}},
   {"@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"@type":"Product","name":"Tarjetas con barniz","url":"/tarjetas-visita/barniz","offers":{"lowPrice":"14.5","priceCurrency":"EUR"}}}]}]}
  </script></head><body>Tarjetas</body></html>`;

const FLYERS = `<html><body><ul class="products">
  <li class="product"><a href="/flyers/a5"><img data-src="/i/a5.jpg" alt="x"><h3 class="product-title">Flyers A5</h3><span class="price">desde 12,50 €</span></a></li>
  <li class="product"><a href="/flyers/a6"><img src="/i/a6.jpg"><h3 class="product-title">Flyers A6</h3><span class="price">1.234,56 €</span></a></li>
  <li class="product"><a href="/flyers/sin-precio"><h3 class="product-title">Sin precio ni foto</h3></a></li>
</ul></body></html>`;

const pages = { 'https://tienda.test/': HOME, 'https://tienda.test/tarjetas-visita': TARJETAS, 'https://tienda.test/flyers': FLYERS, 'https://tienda.test/cintas': '<html><body>Vacía</body></html>' };
const fetcher = async (url) => {
  const key = url.replace(/\/$/, '') || url;
  const html = pages[url] || pages[key] || pages[key + '/'];
  if (!html) throw new Error('La página respondió con el error 404.');
  return { html, url };
};

test('precios en formato español: coma decimal, miles con punto y «desde»', () => {
  assert.deepEqual(catalog.priceFrom('desde 12,50 €'), { price: 12.5, priceText: 'desde 12,50 €' });
  assert.equal(catalog.priceFrom('1.234,56 €').price, 1234.56);
  assert.equal(catalog.priceFrom('€ 9.90').price, 9.9);
  assert.equal(catalog.priceFrom('Gratis').price, null);
  assert.equal(catalog.toNumber('1.234'), 1234);
});

test('secciones del menú: sin contacto, carrito ni webs externas', () => {
  const sections = catalog.extractSections(cheerio.load(HOME), 'https://tienda.test/');
  assert.deepEqual(sections.map((s) => s.name), ['Tarjetas de visita', 'Flyers y folletos', 'Cintas satinadas']);
});

test('productos desde JSON-LD (Product e ItemList) y fichas con precio', () => {
  const t = catalog.extractProducts(cheerio.load(TARJETAS), 'https://tienda.test/tarjetas-visita');
  assert.deepEqual(t.map((p) => [p.name, p.price]), [['Tarjetas de visita 85x55', 9.9], ['Tarjetas con barniz', 14.5]]);
  assert.equal(t[0].image, 'https://tienda.test/img/t1.jpg');
  assert.match(t[1].priceText, /^desde 14,50 €$/);
  const f = catalog.extractProducts(cheerio.load(FLYERS), 'https://tienda.test/flyers');
  assert.deepEqual(f.map((p) => p.name), ['Flyers A5', 'Flyers A6']);
  assert.equal(f[0].image, 'https://tienda.test/i/a5.jpg');
  assert.equal(f[1].price, 1234.56);
});

test('rastreo: lee la portada y cada sección, y avisa de las que fallan', async () => {
  const r = await catalog.crawl('https://tienda.test/', { fetcher });
  assert.equal(r.products.length, 4);
  assert.equal(r.products.find((p) => p.name === 'Flyers A5').section, 'Flyers y folletos');
  assert.equal(r.sections.length, 3);
  assert.match(catalog.statusText(r), /4 productos y 3 secciones/);
});

// ── Sincronización con una base de datos falsa ───────────────────────────────────────────────────────────
function fakeDb({ website = 'tienda.test', missingTable = false } = {}) {
  const calls = { inserted: [], deleted: [], updates: [] };
  const supplier = { id: 's1', name: 'Tienda', website };
  const from = (table) => {
    const q = { _f: {} };
    q.select = () => q; q.eq = (k, v) => { q._f[k] = v; return q; };
    q.maybeSingle = async () => ({ data: table === 'suppliers' ? supplier : null, error: null });
    q.delete = () => { q._op = 'delete'; return q; };
    q.insert = async (rows) => { if (missingTable) return { error: { code: '42P01', message: 'relation does not exist' } }; calls.inserted.push(...rows); return { error: null }; };
    q.update = (v) => { q._op = 'update'; q._v = v; return q; };
    q.then = (res, rej) => { if (q._op === 'delete') { if (missingTable) return Promise.resolve({ error: { code: '42P01', message: 'x' } }).then(res, rej); calls.deleted.push(table); } if (q._op === 'update') calls.updates.push([table, q._v]); return Promise.resolve({ error: null }).then(res, rej); };
    return q;
  };
  return { from, calls };
}

function loadWith(db) {
  const dbPath = require.resolve('../src/config/database');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
  delete require.cache[require.resolve('../src/services/catalog.service')];
  return require('../src/services/catalog.service');
}

test('sincronizar: sustituye el catálogo anterior y guarda productos, secciones y estado', async () => {
  const db = fakeDb();
  const svc = loadWith(db);
  const out = await svc.syncSupplierCatalog('s1', { fetcher });
  assert.equal(out.products, 4);
  assert.equal(out.sections, 3);
  assert.deepEqual(db.calls.deleted, ['supplier_catalog_items']);
  assert.equal(db.calls.inserted.filter((r) => r.kind === 'product').length, 4);
  assert.equal(db.calls.inserted.find((r) => r.name === 'Flyers A6').price, 1234.56);
  assert.ok(db.calls.updates.some(([t, v]) => t === 'suppliers' && v.catalog_synced_at && /4 productos/.test(v.catalog_status)));
});

test('sincronizar sin web en la ficha → error claro 400', async () => {
  const svc = loadWith(fakeDb({ website: '' }));
  await assert.rejects(() => svc.syncSupplierCatalog('s1', { fetcher }), (e) => e.status === 400 && /no tiene web/.test(e.message));
});

test('si falta la tabla del catálogo, indica la migración a ejecutar', async () => {
  const svc = loadWith(fakeDb({ missingTable: true }));
  await assert.rejects(() => svc.syncSupplierCatalog('s1', { fetcher }), (e) => e.status === 503 && /20261211_supplier_catalog\.sql/.test(e.message));
});

test('si la web no se puede abrir se guarda el motivo y no se borra lo anterior', async () => {
  const db = fakeDb();
  const svc = loadWith(db);
  await assert.rejects(() => svc.syncSupplierCatalog('s1', { fetcher: async () => { throw new Error('La página tardó demasiado en responder.'); } }), (e) => e.status === 502);
  assert.deepEqual(db.calls.deleted, []);
  assert.ok(db.calls.updates.some(([t, v]) => t === 'suppliers' && /tardó demasiado/.test(v.catalog_status)));
});
