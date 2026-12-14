/* Proveedores › Catálogo: lista limpia con buscador + panel de detalle.
 * Busca en nombre, tipo, categoría, productos, tarifas, ventajas, catálogo sincronizado desde la web
 * y conceptos de pedidos anteriores ("tarjetas" encuentra al proveedor aunque se escriba "Tarjeta de visita").
 * Usa los mismos datos y funciones de siempre (openEditProvider, deleteProvider, confirmAddCat…). */
(function () {
  'use strict';

  const esc = (s) => (typeof escapeProviderHtml === 'function' ? escapeProviderHtml(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  const PATHS = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    sync: '<path d="M20 11a8 8 0 0 0-14.5-3.5M4 4v4h4M4 13a8 8 0 0 0 14.5 3.5M20 20v-4h-4"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z"/>',
    bag: '<path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18"/>',
    back: '<path d="M15 5 8 12l7 7"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 8"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'
  };
  const ico = (n, s) => '<svg class="spv-i" width="' + (s || 16) + '" height="' + (s || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[n] + '</svg>';

  // ── Texto: sin acentos, minúsculas, singular aproximado ────────────────────────────────────
  const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const stem = (w) => {
    if (w.length > 4 && /(es)$/.test(w) && /[^aeiou]es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && /s$/.test(w)) return w.slice(0, -1);
    return w;
  };
  const words = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter(Boolean);
  const stems = (s) => words(s).map(stem);
  const SYN = { tarjeta: ['tarjeta', 'visita'], cinta: ['cinta', 'lazo', 'satin'], satinada: ['satinad', 'satin'], rollup: ['roll', 'rollup'], logo: ['logo', 'logotip'], web: ['web', 'pagina'], foto: ['foto', 'fotograf'], flyer: ['flyer', 'folleto', 'dipticos'], pegatina: ['pegatina', 'vinilo', 'adhesiv', 'sticker'] };
  const termVariants = (t) => { const base = stem(t); return [base].concat((SYN[base] || []).filter((x) => x !== base)); };

  // ── Datos ────────────────────────────────────────────────────────────────────────────────────
  const CAT = { items: [], ready: null, loading: false, byProv: {}, byKey: {}, upgraded: true };
  function indexCatalog() {
    const by = {}; const ids = {};
    CAT.items.forEach((it, i) => {
      it.key = it.id || (it.supplierId + '#' + i);
      ids[it.key] = it;
      (by[it.supplierId] = by[it.supplierId] || { products: [], sections: [] })[it.kind === 'section' ? 'sections' : 'products'].push(it);
    });
    CAT.byProv = by; CAT.byKey = ids;
  }
  async function loadCatalog(force) {
    if (CAT.loading || (!force && CAT.ready !== null)) return;
    CAT.loading = true;
    try {
      const r = await fetch('/api/suppliers/catalog', { credentials: 'same-origin' });
      if (r.ok) { const d = await r.json(); CAT.items = d.items || []; CAT.ready = d.ready !== false; CAT.upgraded = d.products !== false; indexCatalog(); }
      else CAT.ready = false;
    } catch (e) { CAT.ready = false; }
    CAT.loading = false;
    if (typeof S !== 'undefined' && S.view !== 'pedidos' && S.proj && S.proj.type === 'proveedor') keepScroll(() => render());
  }
  window.ligrowCatalogState = CAT;

  const projectOf = () => DATA.find((x) => x.type === 'proveedor');
  function allProviders(p) {
    const out = [];
    (p.cats || []).forEach((c) => (c.provs || []).forEach((pr) => out.push({ p: pr, cat: c })));
    return out;
  }
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('').toUpperCase();
  const HUES = [14, 214, 152, 268, 32, 188, 336, 96];
  const hue = (n) => HUES[[...String(n || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', ''); } catch (e) { return ''; } };

  function ordersFor(p, pr) {
    const id = pr.id; const nm = norm(pr.name);
    return (p.orders || []).filter((o) => (o.supplierId && o.supplierId === id) || (!o.supplierId && norm(o.supplierName) === nm) || norm(o.supplierName) === nm)
      .sort((a, b) => String(b.orderDate).localeCompare(String(a.orderDate)));
  }

  // ── Búsqueda ─────────────────────────────────────────────────────────────────────────────────
  function haystacks(p, entry) {
    const pr = entry.p;
    const cat = CAT.byProv[pr.id] || { products: [], sections: [] };
    return [
      { w: 10, label: 'nombre', text: pr.name },
      { w: 6, label: 'tipo', text: pr.type + ' ' + entry.cat.name },
      { w: 5, label: 'productos', text: pr.productList },
      { w: 5, label: 'tarifas', text: (pr.prices || []).map((r) => r.prod).join(' ') },
      { w: 3, label: 'ventajas', text: pr.highlightNote },
      { w: 4, label: 'catálogo web', text: cat.products.map((i) => i.name + ' ' + i.section).join(' ') },
      { w: 3, label: 'secciones web', text: cat.sections.map((i) => i.name).join(' ') },
      { w: 2, label: 'pedidos', text: ordersFor(p, pr).map((o) => o.concept + ' ' + (o.productTitle || '')).join(' ') }
    ];
  }
  function matchEntry(p, entry, terms) {
    if (!terms.length) return { score: 0, where: [] };
    return scoreTerms(terms, haystacks(p, entry));
  }
  function matchProduct(it, entry, terms) {
    if (!terms.length) return { score: 0, where: [] };
    return scoreTerms(terms, [
      { w: 10, label: 'nombre', text: it.name }, { w: 6, label: 'proveedor', text: entry ? entry.p.name + ' ' + entry.p.type + ' ' + entry.cat.name : '' },
      { w: 5, label: 'sección', text: it.section }, { w: 3, label: 'descripción', text: it.description }, { w: 3, label: 'especificaciones', text: it.specs }
    ]);
  }
  function scoreTerms(terms, list) {
    const hs = list.map((h) => ({ ...h, ws: stems(h.text) }));
    let score = 0; const where = new Set();
    for (const t of terms) {
      const vs = termVariants(t);
      let best = 0; let bestLabel = '';
      for (const h of hs) {
        const hit = h.ws.some((w) => vs.some((v, i) => (i === 0 ? w.startsWith(v) : w.includes(v))));
        if (hit && h.w > best) { best = h.w; bestLabel = h.label; }
      }
      if (!best) return null; // todos los términos deben aparecer
      score += best; where.add(bestLabel);
    }
    return { score, where: [...where] };
  }

  function hl(text, terms) {
    const raw = String(text == null ? '' : text);
    if (!terms.length) return esc(raw);
    const stemsT = terms.flatMap(termVariants).filter((x) => x.length > 1);
    let out = ''; const re = /[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu; let m;
    while ((m = re.exec(raw))) {
      const tok = m[0];
      const n = norm(tok);
      out += /^[\p{L}\p{N}]/u.test(tok) && stemsT.some((s) => n.startsWith(s) || stem(n).startsWith(s)) ? '<mark>' + esc(tok) + '</mark>' : esc(tok);
    }
    return out;
  }

  // ── Piezas ───────────────────────────────────────────────────────────────────────────────────
  function logo(pr, size) {
    const h = hue(pr.name);
    return '<span class="spv-logo' + (size === 'lg' ? ' lg' : '') + '" style="--h:' + h + '">' + esc(initials(pr.name)) + '</span>';
  }
  function tagsFor(pr, terms) {
    const list = String(pr.productList || '').split(/[\n,;·•]+/).map((x) => x.trim()).filter(Boolean);
    const rates = (pr.prices || []).map((r) => r.prod).filter(Boolean);
    const cat = (CAT.byProv[pr.id] || { products: [] }).products.map((i) => i.name);
    const seen = new Set(); const all = [];
    list.concat(rates, cat).forEach((x) => { const k = norm(x); if (!seen.has(k)) { seen.add(k); all.push(x); } });
    const tv = terms.flatMap(termVariants);
    const hit = (x) => stems(x).some((w) => tv.some((v) => w.startsWith(v)));
    const ordered = terms.length ? all.filter(hit).concat(all.filter((x) => !hit(x))) : all;
    return { shown: ordered.slice(0, 4), more: Math.max(0, ordered.length - 4), total: all.length };
  }
  function thumbs(pr) {
    const imgs = ((CAT.byProv[pr.id] || { products: [] }).products).filter((i) => i.image);
    if (!imgs.length) return '';
    return '<div class="spv-thumbs">' + imgs.slice(0, 6).map((i) => '<span class="spv-tm" title="' + esc(i.name) + '"><img src="' + esc(i.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"></span>').join('') + (imgs.length > 6 ? '<span class="spv-tm more">+' + (imgs.length - 6) + '</span>' : '') + '</div>';
  }
  function row(p, entry, sel, terms, m) {
    const pr = entry.p; const id = String(pr.id || '');
    const tg = tagsFor(pr, terms);
    const note = pr.highlightNote ? '<span class="spv-adv" title="' + esc(pr.highlightNote) + '">' + ico('star', 13) + '<span>' + esc(pr.highlightNote) + '</span></span>' : '';
    const why = terms.length && m && m.where.length && !m.where.every((w) => w === 'nombre') ? '<span class="spv-why">coincide en ' + esc(m.where.filter((w) => w !== 'nombre').join(', ')) + '</span>' : '';
    const sync = pr.catalogSyncedAt ? '<span class="spv-sync ok" title="Catálogo sincronizado ' + esc(fmtDate(pr.catalogSyncedAt)) + '">' + ico('sync', 12) + (CAT.byProv[pr.id] ? CAT.byProv[pr.id].products.length : 0) + ' prod.</span>' : '';
    return '<div class="spv-row' + (id === sel ? ' sel' : '') + '" role="button" tabindex="0" onclick="spvSelect(\'' + esc(id) + '\')" onkeydown="if(event.key===\'Enter\')spvSelect(\'' + esc(id) + '\')">' +
      logo(pr) +
      '<div class="spv-main"><div class="spv-t"><b>' + hl(pr.name, terms) + '</b><span class="spv-ty">' + hl(pr.type || 'Proveedor', terms) + '</span>' + why + '</div>' +
        '<div class="spv-tags">' + tg.shown.map((x) => '<span class="spv-tag">' + hl(x, terms) + '</span>').join('') + (tg.more ? '<span class="spv-tag more">+' + tg.more + '</span>' : '') + (!tg.total ? '<span class="spv-tag empty">Sin productos añadidos</span>' : '') + '</div>' +
        thumbs(pr) + note + '</div>' +
      '<div class="spv-side"><span class="spv-catchip">' + esc(entry.cat.ico || '📁') + ' ' + esc(entry.cat.name) + '</span>' +
        '<span class="spv-contact">' + (pr.email ? '<span title="' + esc(pr.email) + '">' + ico('mail', 14) + '</span>' : '') + (pr.phone ? '<span title="' + esc(pr.phone) + '">' + ico('phone', 14) + '</span>' : '') + (pr.website ? '<span title="' + esc(pr.website) + '">' + ico('globe', 14) + '</span>' : '') + '</span>' + sync + '</div>' +
    '</div>';
  }

  function chips(p, active) {
    const total = allProviders(p).length;
    const one = (id, label, n, extra) => '<button type="button" class="spv-chip' + (active === id ? ' on' : '') + '" onclick="spvCat(\'' + esc(id) + '\')">' + label + '<i>' + n + '</i>' + (extra || '') + '</button>';
    const cats = (p.cats || []).map((c) => '<span class="spv-chipw">' + one(c.id, esc(c.ico || '📁') + ' ' + esc(c.name), (c.provs || []).length) + '<button type="button" class="spv-chip-x" title="Eliminar categoría" aria-label="Eliminar categoría ' + esc(c.name) + '" onclick="deleteProviderCategory(\'' + esc(c.id) + '\',event)">×</button></span>').join('');
    const add = S.addingCat
      ? '<span class="spv-addcat"><input id="cat-input" class="spv-catin" placeholder="Nombre de la categoría…" onkeydown="if(event.key===\'Enter\')confirmAddCat();if(event.key===\'Escape\')cancelAddCat()"><button type="button" class="spv-ok" onclick="confirmAddCat()">OK</button><button type="button" class="spv-ib" onclick="cancelAddCat()" aria-label="Cancelar">' + ico('x', 14) + '</button></span>'
      : '<button type="button" class="spv-chip add" onclick="startAddCat()">' + ico('plus', 13) + ' Categoría</button>';
    return '<div class="spv-chips">' + one('', 'Todos', total) + cats + add + '</div>';
  }

  // ── Productos: tarjetas, ficha y formulario ───────────────────────────────────────────────────────
  const fmtEur = (n) => Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const priceOf = (it) => it.priceText || (it.price != null ? fmtEur(it.price) : '');
  const entryOf = (p, supplierId) => allProviders(p).find((e) => String(e.p.id) === String(supplierId));
  function pimg(it) {
    return '<div class="spv-pimg"><span class="spv-phd">' + esc(initials(it.name)) + '</span>' +
      (it.image ? '<img src="' + esc(it.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : '') +
      (it.source === 'manual' ? '<em class="spv-badge">Ficha</em>' : '') + '</div>';
  }
  function pcard(it, entry, terms, withSupplier) {
    const price = priceOf(it);
    return '<div class="spv-pc' + (S.spProd === it.key ? ' sel' : '') + '" role="button" tabindex="0" onclick="spvProd(\'' + esc(it.key) + '\')" onkeydown="if(event.key===\'Enter\')spvProd(\'' + esc(it.key) + '\')">' + pimg(it) +
      '<div class="spv-pbody">' + (withSupplier && entry ? '<span class="spv-psup">' + esc(entry.p.name) + '</span>' : '') + '<b>' + hl(it.name, terms) + '</b>' +
      (it.section ? '<small>' + esc(it.section) + '</small>' : '') +
      '<div class="spv-pprice">' + (price ? '<strong>' + esc(price) + '</strong>' : '<span class="none">Consultar precio</span>') + (it.distPriceText ? '<span class="spv-dist" title="Tu precio de distribuidor">Distribuidor ' + esc(it.distPriceText) + '</span>' : '') + '</div><span class="spv-view-product">Ver producto →</span></div></div>';
  }
  function specTable(specs) {
    const rows = String(specs || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!rows.length) return '';
    return '<table class="spv-spec"><tbody>' + rows.map((l) => { const i = l.indexOf(':'); return i > 0 && i < 60 ? '<tr><th>' + esc(l.slice(0, i)) + '</th><td>' + esc(l.slice(i + 1).trim()) + '</td></tr>' : '<tr><td colspan="2">' + esc(l) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  function productPanel(p, it, entry) {
    const price = priceOf(it);
    const sup = entry ? entry.p : { id: it.supplierId, name: 'Proveedor' };
    return '<div class="spv-ph-bar"><button type="button" class="spv-back" onclick="spvProd(null)">' + ico('back', 15) + esc(sup.name) + '</button><button type="button" class="spv-ib" onclick="spvClose()" aria-label="Cerrar">' + ico('x', 18) + '</button></div>' +
      '<div class="spv-big"><span class="spv-phd">' + esc(initials(it.name)) + '</span>' + (it.image ? '<img src="' + esc(it.image) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '') + '</div>' +
      '<h3 class="spv-ptitle">' + esc(it.name) + '</h3>' +
      '<div class="spv-pmeta">' + (it.section ? '<span class="spv-tag">' + esc(it.section) + '</span>' : '') + '<span class="spv-tag">' + (it.source === 'manual' ? 'Ficha manual' : 'Leído de su web') + '</span></div>' +
      '<div class="spv-prices"><div><span>Precio</span><b>' + (price ? esc(price) : '<i>Consultar</i>') + '</b></div>' + '<div class="dist"><span>' + ico('star', 13) + ' Distribuidor</span><b>' + (it.distPriceText ? esc(it.distPriceText) : '<i>Sin anotar</i>') + '</b></div></div>' +
      (it.description ? '<p class="spv-desc">' + esc(it.description).replace(/\n/g, '<br>') + '</p>' : '') +
      (it.specs ? '<div class="spv-sec"><h4>Especificaciones</h4>' + specTable(it.specs) + '</div>' : '') +
      '<div class="spv-pact wrap">' + (it.url ? '<a class="spv-btn" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + ico('ext', 14) + 'Ver en su web</a>' : '') +
      (it.id ? '<button type="button" class="spv-btn" onclick="spvEditProduct(\'' + esc(it.key) + '\')">' + ico('edit', 14) + 'Editar ficha</button>' : '') +
      (it.url && it.id ? '<button type="button" class="spv-btn ghost" id="spv-fill" onclick="spvFillFromPage(\'' + esc(it.key) + '\')">' + ico('sync', 14) + 'Completar desde su página</button>' : '') +
      (it.id ? '<button type="button" class="spv-btn ghost danger" onclick="spvDeleteProduct(\'' + esc(it.key) + '\')">' + ico('trash', 14) + 'Eliminar</button>' : '') + '</div>' +
      (S.spErr && S.spErr.id === 'p:' + it.key ? '<p class="spv-stat err">' + esc(S.spErr.msg) + '</p>' : '');
  }

  // Imagen → JPG pequeño (la ficha se guarda en la base de datos): máx. 720 px
  window.spvDownscale = function (source, max) {
    return new Promise((resolve, reject) => {
      const draw = (src) => {
        const img = new Image();
        img.onload = () => {
          const k = Math.min(1, (max || 720) / Math.max(img.width, img.height));
          const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = () => reject(new Error('No se ha podido leer la imagen.'));
        img.src = src;
      };
      if (typeof source === 'string') return draw(source);
      const r = new FileReader(); r.onload = () => draw(r.result); r.onerror = () => reject(new Error('No se ha podido leer el archivo.')); r.readAsDataURL(source);
    });
  };

  let FORM = null;
  function formHtml() {
    const p = projectOf(); const f = FORM;
    const sups = allProviders(p).map((e) => '<option value="' + esc(e.p.id) + '"' + (String(e.p.id) === String(f.supplierId) ? ' selected' : '') + '>' + esc(e.p.name) + '</option>').join('');
    const inp = (id, label, val, ph, extra) => '<label class="spf-f"><span>' + label + '</span><input id="' + id + '" value="' + esc(val || '') + '" placeholder="' + esc(ph || '') + '" ' + (extra || '') + '></label>';
    return '<div class="spf-ov" onclick="if(event.target===this)spvCloseForm()"><div class="spf" role="dialog" aria-modal="true" aria-label="Ficha de producto">' +
      '<div class="spf-h"><h3>' + (f.id ? 'Editar ficha' : 'Nuevo producto') + '</h3><button type="button" class="spv-ib" onclick="spvCloseForm()" aria-label="Cerrar">' + ico('x', 18) + '</button></div>' +
      '<div class="spf-b">' +
        '<label class="spf-f"><span>Proveedor</span><select id="spf-sup"' + (f.id ? ' disabled' : '') + '>' + sups + '</select></label>' +
        '<div class="spf-imp"><input id="spf-page" placeholder="Pega el enlace del producto en su web para rellenar la ficha…" value="' + esc(f.pageUrl || '') + '" onkeydown="if(event.key===\'Enter\'){event.preventDefault();spvImportForm()}"><button type="button" class="spv-btn" id="spf-impbtn" onclick="spvImportForm()">' + ico('sync', 14) + 'Importar</button></div>' +
        '<p class="spf-msg" id="spf-msg">' + esc(f.msg || '') + '</p>' +
        '<div class="spf-row"><div class="spf-img" id="spf-imgbox">' + imgBoxHtml() + '</div><div class="spf-col">' +
          inp('spf-name', 'Nombre *', f.name, 'Cinta satinada 25 mm') + inp('spf-section', 'Sección / familia', f.section, 'Cintas') + '</div></div>' +
        '<div class="spf-grid">' + inp('spf-price', 'Precio', f.price_text, '3,50 € / rollo') + inp('spf-dist', 'Mi precio de distribuidor', f.dist_price_text, '2,60 € / rollo') + inp('spf-url', 'Enlace del producto', f.url, 'https://…') + inp('spf-imgurl', 'Dirección de la imagen (opcional)', /^data:/.test(f.image || '') ? '' : f.image, 'https://…/foto.jpg', 'oninput="spvImgUrl(this.value)"') + '</div>' +
        '<label class="spf-f"><span>Descripción</span><textarea id="spf-desc" rows="3" placeholder="Para qué sirve, materiales, usos…">' + esc(f.description || '') + '</textarea></label>' +
        '<label class="spf-f"><span>Especificaciones (una por línea: «Ancho: 25 mm»)</span><textarea id="spf-specs" rows="5" placeholder="Ancho: 25 mm&#10;Longitud: 25 m&#10;Pedido mínimo: 10 rollos">' + esc(f.specs || '') + '</textarea></label>' +
      '</div><div class="spf-ft"><span class="spf-msg err" id="spf-err"></span><button type="button" class="spv-btn" onclick="spvCloseForm()">Cancelar</button><button type="button" class="spv-btn primary" id="spf-save" onclick="spvSaveForm()">Guardar ficha</button></div></div></div>';
  }
  function imgBoxHtml() {
    const f = FORM;
    return (f.image ? '<img src="' + esc(f.image) + '" alt="" referrerpolicy="no-referrer">' : '<span>' + ico('image', 26) + '</span>') +
      '<label class="spf-up">' + (f.image ? 'Cambiar foto' : 'Subir foto') + '<input type="file" accept="image/*" onchange="spvPickImage(this)"></label>';
  }
  function openForm(init) {
    closeForm();
    FORM = Object.assign({ id: '', supplierId: '', name: '', section: '', price_text: '', dist_price_text: '', url: '', image: '', description: '', specs: '', pageUrl: '', msg: '' }, init);
    const d = document.createElement('div'); d.id = 'spv-modal'; d.innerHTML = formHtml(); document.body.appendChild(d);
    setTimeout(() => { const el = document.getElementById(FORM && FORM.id ? 'spf-name' : (FORM && FORM.name ? 'spf-name' : 'spf-page')); if (el) el.focus(); }, 30);
  }
  function closeForm() { const m = document.getElementById('spv-modal'); if (m) m.remove(); FORM = null; }
  const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
  function readForm() {
    FORM.name = val('spf-name'); FORM.section = val('spf-section'); FORM.price_text = val('spf-price'); FORM.dist_price_text = val('spf-dist');
    FORM.url = val('spf-url'); FORM.description = val('spf-desc'); FORM.specs = val('spf-specs'); FORM.pageUrl = val('spf-page');
    if (!FORM.id) FORM.supplierId = val('spf-sup') || FORM.supplierId;
  }
  function renderForm() { const m = document.getElementById('spv-modal'); if (m) m.innerHTML = formHtml(); }
  window.spvCloseForm = closeForm;
  window.spvImgUrl = function (v) { if (!FORM) return; FORM.image = String(v || '').trim(); const b = document.getElementById('spf-imgbox'); if (b) b.innerHTML = imgBoxHtml(); };
  window.spvPickImage = async function (input) {
    const file = input.files && input.files[0]; if (!file || !FORM) return;
    try { const data = await window.spvDownscale(file); readForm(); FORM.image = data; renderForm(); } catch (e) { const m = document.getElementById('spf-err'); if (m) m.textContent = e.message; }
  };
  window.spvImportForm = async function () {
    readForm();
    const url = FORM.pageUrl.trim(); if (!url) return;
    const btn = document.getElementById('spf-impbtn'); if (btn) btn.disabled = true;
    try {
      const r = await supplierRequest('/catalog/import', { method: 'POST', body: JSON.stringify({ url }) });
      const d = r.product || {};
      Object.assign(FORM, { name: d.name || FORM.name, url: d.url || FORM.url, image: d.image || FORM.image, price_text: d.priceText || FORM.price_text, description: d.description || FORM.description, specs: d.specs || FORM.specs, msg: 'Datos leídos de la página. Revísalos antes de guardar.' });
    } catch (e) { FORM.msg = e.message || 'No se ha podido leer esa página.'; }
    renderForm();
  };
  window.spvSaveForm = async function () {
    readForm();
    const err = document.getElementById('spf-err');
    if (!FORM.name.trim()) { if (err) err.textContent = 'Falta el nombre del producto.'; return; }
    if (!FORM.supplierId) { if (err) err.textContent = 'Elige un proveedor.'; return; }
    const btn = document.getElementById('spf-save'); if (btn) btn.disabled = true;
    const body = { name: FORM.name, section: FORM.section, price_text: FORM.price_text, dist_price_text: FORM.dist_price_text, url: FORM.url, image: FORM.image, description: FORM.description, specs: FORM.specs };
    try {
      const sid = FORM.supplierId;
      const r = FORM.id
        ? await supplierRequest('/' + encodeURIComponent(sid) + '/catalog/items/' + encodeURIComponent(FORM.id), { method: 'PUT', body: JSON.stringify(body) })
        : await supplierRequest('/' + encodeURIComponent(sid) + '/catalog/items', { method: 'POST', body: JSON.stringify(body) });
      closeForm();
      await reload();
      if (r && r.item) { S.spSel = String(sid); S.spProd = (CAT.items.find((x) => x.id === r.item.id) || {}).key || null; }
      keepScroll(() => render());
    } catch (e) { if (err) err.textContent = e.message || 'No se ha podido guardar.'; if (btn) btn.disabled = false; }
  };
  async function reload() { CAT.ready = null; CAT.loading = false; CAT.loading = true; try { const r = await fetch('/api/suppliers/catalog', { credentials: 'same-origin' }); if (r.ok) { const d = await r.json(); CAT.items = d.items || []; CAT.ready = d.ready !== false; CAT.upgraded = d.products !== false; indexCatalog(); } else CAT.ready = false; } catch (e) { CAT.ready = false; } CAT.loading = false; }

  // ── Panel de detalle ─────────────────────────────────────────────────────────────────────────
  function panel(p, entry, terms) {
    const entryPanel = entry;
    const pr = entry.p; const cat = entry.cat; const id = String(pr.id);
    const data = CAT.byProv[pr.id] || { products: [], sections: [] };
    const q = norm(S.spPq || '');
    const pTerms = stems(S.spPq || '');
    const filt = (list) => (pTerms.length ? list.filter((it) => pTerms.every((t) => stems(it.name + ' ' + (it.section || '')).some((w) => termVariants(t).some((v) => w.startsWith(v))))) : list);
    const prods = filt(data.products);
    const web = typeof providerWebsiteHtml === 'function' ? providerWebsiteHtml(pr.website) : '';
    const info = [
      pr.email ? ['Email', '<a href="mailto:' + esc(pr.email) + '">' + esc(pr.email) + '</a>'] : null,
      pr.phone ? ['Teléfono', '<a href="tel:' + esc(String(pr.phone).replace(/\s+/g, '')) + '">' + esc(pr.phone) + '</a>'] : null,
      web ? ['Web', web] : null,
      pr.payment ? ['Pago', esc(pr.payment)] : null,
      pr.leadTime ? ['Plazo', esc(pr.leadTime)] : null
    ].filter(Boolean);
    const infoHtml = info.length ? '<div class="spv-info">' + info.map(([k, v]) => '<div><span>' + k + '</span><b>' + v + '</b></div>').join('') + '</div>' : '<p class="spv-muted">Sin datos de contacto todavía. Pulsa «Editar» para añadirlos.</p>';

    const adv = '<div class="spv-sec"><h4>' + ico('star', 15) + 'Mis ventajas como distribuidor</h4>' +
      (pr.highlightNote ? '<p class="spv-note">' + esc(pr.highlightNote).replace(/\n/g, '<br>') + '</p>' : '<p class="spv-muted">Aún no has anotado condiciones especiales (descuentos, precios de distribuidor, pedido mínimo…). Añádelas en «Editar» → Nota destacada.</p>') + '</div>';

    const rates = pr.prices && pr.prices.length ? '<div class="spv-sec"><h4>' + ico('card', 15) + 'Tarifas</h4><table class="spv-tbl"><thead><tr><th>Producto</th><th>Cantidad</th><th>Precio</th></tr></thead><tbody>' +
      pr.prices.map((r) => '<tr><td>' + esc(r.prod || '') + '</td><td class="m">' + esc(r.qty || '') + '</td><td class="pr">' + esc(r.price || '') + '</td></tr>').join('') + '</tbody></table></div>' : '';

    const lines = String(pr.productList || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
    const list = lines.length ? '<div class="spv-sec"><h4>' + ico('bag', 15) + 'Productos y servicios</h4><ul class="spv-ul">' + lines.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '';

    // Catálogo (web + fichas manuales)
    const syncing = S.spSync === id;
    const status = pr.catalogSyncedAt ? 'Web leída el ' + esc(fmtDate(pr.catalogSyncedAt)) + (pr.catalogStatus ? ' · ' + esc(pr.catalogStatus) : '') : (pr.catalogStatus ? esc(pr.catalogStatus) : (pr.website ? 'Aún no se ha leído su web.' : ''));
    const needsMig = CAT.ready === false;
    let webBody;
    const secs = data.sections.length ? '<div class="spv-secs"><small>Secciones de su web</small><div>' + data.sections.slice(0, 40).map((x) => x.url ? '<a class="spv-tag" target="_blank" rel="noopener" href="' + esc(x.url) + '">' + hl(x.name, pTerms) + '</a>' : '<span class="spv-tag">' + esc(x.name) + '</span>').join('') + '</div></div>' : '';
    if (needsMig) webBody = '<p class="spv-muted">El catálogo aún no está activado en la base de datos. Ejecuta las migraciones <code>20261211_supplier_catalog.sql</code> y <code>20261212_catalog_products.sql</code> en Supabase.</p>';
    else if (!data.products.length) webBody = '<div class="spv-emptyp"><span>' + ico('image', 28) + '</span><b>Aún no hay productos</b><p>' + (pr.website ? 'Pulsa «Sincronizar» para leer su web, o ' : '') + 'añade fichas a mano (foto, precio, especificaciones). También puedes pedírselo al asistente: dale una captura, un PDF o un enlace del producto.</p></div>' + secs;
    else {
      const shown = prods.slice(0, S.spAll === id ? 400 : 12);
      const more = prods.length > 12 && S.spAll !== id ? '<button type="button" class="spv-more" onclick="spvShowAll(\'' + esc(id) + '\')">Ver los ' + prods.length + ' productos</button>' : '';
      webBody = (data.products.length > 6 ? '<div class="spv-psearch">' + ico('search', 14) + '<input id="spv-pq" type="search" placeholder="Buscar en su catálogo…" value="' + esc(S.spPq || '') + '" oninput="spvPq(this.value)"></div>' : '') +
        (prods.length ? '<div class="spv-pgrid">' + shown.map((it) => pcard(it, entry, pTerms, false)).join('') + '</div>' + more : '<p class="spv-muted">Ningún producto coincide con «' + esc(q) + '».</p>') + secs;
    }
    const catSec = '<div class="spv-sec"><div class="spv-sech"><h4>' + ico('grid', 15) + 'Catálogo de productos' + (data.products.length ? ' <span class="spv-n">' + data.products.length + '</span>' : '') + '</h4><span class="spv-sechb">' +
      (CAT.ready !== false ? '<button type="button" class="spv-btn ghost" onclick="spvAddProduct(\'' + esc(id) + '\')">' + ico('plus', 14) + 'Producto</button>' : '') +
      (pr.website && !needsMig ? '<button type="button" class="spv-btn" ' + (syncing ? 'disabled' : '') + ' onclick="spvSync(\'' + esc(id) + '\')">' + ico('sync', 14) + (syncing ? 'Leyendo su web…' : (pr.catalogSyncedAt ? 'Actualizar' : 'Sincronizar')) + '</button>' : '') + '</span></div>' +
      (status || (S.spErr && S.spErr.id === id) ? '<p class="spv-stat' + (S.spErr && S.spErr.id === id ? ' err' : '') + '">' + (S.spErr && S.spErr.id === id ? esc(S.spErr.msg) : status) + '</p>' : '') + webBody +
      '<p class="spv-fine">De su web solo se leen datos públicos; los precios de distribuidor (con login) se anotan en cada ficha o en «Mis ventajas».</p></div>';

    const orders = ordersFor(p, pr);
    const ord = '<div class="spv-sec"><div class="spv-sech"><h4>' + ico('clock', 15) + 'Pedidos recientes</h4><button type="button" class="spv-btn ghost" onclick="spvNewOrder(\'' + esc(id) + '\')">' + ico('plus', 14) + 'Nuevo pedido</button></div>' +
      (orders.length ? '<ul class="spv-ord">' + orders.slice(0, 5).map((o) => '<li><span>' + esc(fmtDate(o.orderDate)) + '</span><b>' + esc(o.concept || 'Pedido') + '</b><em>' + (o.totalAmount ? esc(Number(o.totalAmount).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })) : '') + '</em></li>').join('') + '</ul>' + (orders.length > 5 ? '<p class="spv-fine">' + (orders.length - 5) + ' pedidos más en la pestaña Pedidos.</p>' : '') : '<p class="spv-muted">Todavía no has comprado a este proveedor.</p>') + '</div>';

    return '<div class="spv-ph">' + logo(pr, 'lg') + '<div class="spv-pht"><h3>' + esc(pr.name) + '</h3><span>' + esc(pr.type || 'Proveedor') + ' · ' + esc(cat.ico || '') + ' ' + esc(cat.name) + '</span></div>' +
      '<button type="button" class="spv-ib" onclick="spvClose()" aria-label="Cerrar">' + ico('x', 18) + '</button></div>' +
      '<div class="spv-pact"><button type="button" class="spv-btn" onclick="openEditProvider(\'' + esc(p.id) + '\',\'' + esc(cat.id) + '\',\'' + esc(id) + '\')">' + ico('edit', 14) + 'Editar</button>' +
      '<button type="button" class="spv-btn ghost danger" onclick="deleteProvider(\'' + esc(p.id) + '\',\'' + esc(cat.id) + '\',\'' + esc(id) + '\',event)">' + ico('trash', 14) + 'Eliminar</button></div>' +
      '<div class="spv-body">' + infoHtml + adv + catSec + rates + list + ord + '</div>';
  }

  // ── Vista ────────────────────────────────────────────────────────────────────────────────────
  function keepScroll(fn) {
    const ct = document.querySelector('.ct'); const side = document.querySelector('.spv-panel');
    const a = ct ? ct.scrollTop : 0; const b = side ? side.scrollTop : 0;
    const out = fn();
    const ct2 = document.querySelector('.ct'); if (ct2) ct2.scrollTop = a;
    const s2 = document.querySelector('.spv-panel'); if (s2) s2.scrollTop = b;
    return out;
  }
  function refocus(id, pos) {
    setTimeout(() => { const el = document.getElementById(id); if (el) { el.focus(); try { const v = el.value; el.setSelectionRange(pos == null ? v.length : pos, pos == null ? v.length : pos); } catch (e) { /* sin selección */ } } }, 0);
  }

  window.ligrowSuppliersView = function (p) {
    if (CAT.ready === null) loadCatalog();
    const entries = allProviders(p);
    const terms = stems(S.spQ || '');
    const active = S.spCat || '';
    const mode = S.spMode === 'prov' ? 'prov' : 'prod';
    const catName = active ? ((p.cats || []).find((c) => c.id === active) || {}).name : '';
    const inCat = (e) => !active || e.cat.id === active;
    const prodsAll = [];
    entries.filter(inCat).forEach((e) => ((CAT.byProv[e.p.id] || { products: [] }).products).forEach((it) => prodsAll.push({ it, e })));

    let body; let count; let noun;
    if (mode === 'prod') {
      let list = prodsAll.filter((x) => !S.spSection || x.it.section === S.spSection).map((x) => ({ ...x, m: matchProduct(x.it, x.e, terms) })).filter((x) => x.m);
      if (terms.length) list.sort((a, b) => b.m.score - a.m.score);
      count = list.length; noun = ['producto', 'productos'];
      const cap = S.spShow || 60;
      if (!prodsAll.length) body = '<div class="spv-empty"><b>Todavía no hay productos en el catálogo</b><span>Abre un proveedor y pulsa «Sincronizar» para leer su web, o añade fichas a mano. También puedes decirle al asistente: «añade a Dortex la cinta satinada de 25 mm a 3,50 €» o enviarle una captura del producto.</span><button type="button" class="spv-btn" onclick="spvMode(\'prov\')">Ver proveedores</button></div>';
      else if (!list.length) body = '<div class="spv-empty"><b>Ningún producto coincide con «' + esc(S.spQ) + '»</b><span>Prueba con otra palabra.</span></div>';
      else body = '<div class="spv-gallery">' + list.slice(0, cap).map((x) => pcard(x.it, x.e, terms, true)).join('') + '</div>' + (list.length > cap ? '<div class="spv-moreb"><button type="button" class="spv-more" onclick="spvShowMore()">Ver más (' + (list.length - cap) + ')</button></div>' : '');
    } else {
      const list = entries.filter(inCat).map((e) => ({ e, m: matchEntry(p, e, terms) })).filter((x) => x.m);
      if (terms.length) list.sort((a, b) => b.m.score - a.m.score);
      count = list.length; noun = ['proveedor', 'proveedores'];
      if (!entries.length) body = '<div class="spv-empty"><b>Aún no hay proveedores</b><span>Crea una categoría y añade tu primer proveedor.</span><button type="button" class="spv-new" data-provider-project="' + esc(p.id) + '" data-provider-category="' + esc((p.cats && p.cats[0] && p.cats[0].id) || '') + '">' + ico('plus', 16) + 'Añadir proveedor</button></div>';
      else if (!list.length) body = '<div class="spv-empty"><b>Ningún proveedor coincide con «' + esc(S.spQ) + '»</b><span>Prueba con otra palabra' + (catName ? ' o busca en todas las categorías.' : '.') + '</span>' + (catName ? '<button type="button" class="spv-btn" onclick="spvCat(\'\')">Buscar en todas</button>' : '') + '</div>';
      else body = '<div class="spv-list">' + list.map((x) => row(p, x.e, S.spSel, terms, x.m)).join('') + '</div>';
    }

    const sel = S.spSel && entries.find((e) => String(e.p.id) === S.spSel) ? S.spSel : null;
    const selEntry = sel ? entries.find((e) => String(e.p.id) === sel) : null;
    const prodSel = S.spProd ? CAT.byKey[S.spProd] : null;
    const prodEntry = prodSel ? entryOf(p, prodSel.supplierId) : null;
    const showProd = prodSel && prodEntry;
    const showSup = !showProd && selEntry;

    const seg = '<div class="spv-seg" role="tablist"><button type="button" class="' + (mode === 'prov' ? 'on' : '') + '" onclick="spvMode(\'prov\')">' + ico('list', 15) + 'Proveedores</button><button type="button" class="' + (mode === 'prod' ? 'on' : '') + '" onclick="spvMode(\'prod\')">' + ico('grid', 15) + 'Productos' + (prodsAll.length ? '<i>' + prodsAll.length + '</i>' : '') + '</button></div>';
    const head = '<div class="spv-card"><div class="spv-bar"><label class="spv-search">' + ico('search', 18) +
      '<input id="spv-q" type="search" autocomplete="off" placeholder="Buscar proveedor, producto o servicio… (p. ej. tarjetas, cintas, flyers)" value="' + esc(S.spQ || '') + '" oninput="spvQ(this.value)" onkeydown="if(event.key===\'Escape\'){spvQ(\'\');}">' +
      (S.spQ ? '<button type="button" class="spv-clear" onclick="spvQ(\'\')" aria-label="Borrar búsqueda">' + ico('x', 15) + '</button>' : '') + '</label>' + seg +
      (mode === 'prod' && CAT.ready !== false ? '<button type="button" class="spv-new" onclick="spvAddProduct()">' + ico('plus', 16) + 'Producto</button>' : '') + '</div>' +
      chips(p, active) + (mode === 'prod' ? sectionChips(prodsAll) + calculator() : '') +
      '<div class="spv-count">' + (terms.length ? count + (count === 1 ? ' resultado' : ' resultados') + ' para «' + esc(S.spQ) + '»' : count + ' ' + (count === 1 ? noun[0] : noun[1]) + (catName ? ' en ' + esc(catName) : '')) + '</div>' + body + '</div>';

    const side = showProd ? '<div class="spv-backdrop" onclick="spvClose()"></div><aside class="spv-panel" aria-label="Ficha del producto">' + productPanel(p, prodSel, prodEntry) + '</aside>'
      : showSup ? '<div class="spv-backdrop" onclick="spvClose()"></div><aside class="spv-panel" aria-label="Ficha del proveedor">' + panel(p, selEntry, terms) + '</aside>' : '';
    return '<div class="spv' + (side ? ' has-panel' : '') + '"><div class="spv-main-col">' + head + '</div>' + side + '</div>';
  };


  function sectionChips(items) {
    const sections = [...new Set(items.map(x => x.it.section).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'es'));
    if (!sections.length) return '';
    return '<div class="spv-section-label">Explorar por tipo de producto</div><div class="spv-sections"><button class="spv-section ' + (!S.spSection ? 'on' : '') + '" onclick="spvSection(\'\')">Todos los productos</button>' +
      sections.map((section, index) => '<button class="spv-section ' + (S.spSection === section ? 'on' : '') + '" data-section-index="' + index + '" onclick="spvSectionFromButton(this)">' + esc(section) + '</button>').join('') + '</div>';
  }
  window.spvSectionFromButton = function (button) { window.spvSection(button.textContent); };
  function calculator() {
    return '<details class="spv-calculator"><summary>Calculadora de rentabilidad <span>Calcula tu precio de venta →</span></summary>' +
      '<div class="spv-calcgrid"><label>Tarifa proveedor (€)<input type="number" min="0" step="0.01" value="100" data-calc="rate" oninput="spvCalculate(this)"></label>' +
      '<label>Transporte (€)<input type="number" min="0" step="0.01" value="8" data-calc="shipping" oninput="spvCalculate(this)"></label>' +
      '<label>Descuento profesional (%)<input type="number" min="0" max="100" step="0.1" value="20" data-calc="discount" oninput="spvCalculate(this)"></label>' +
      '<label>Margen sobre venta (%)<input type="number" min="0" max="99.9" step="0.1" value="35" data-calc="margin" oninput="spvCalculate(this)"></label>' +
      '<label>IVA (%)<input type="number" min="0" max="100" step="0.1" value="21" data-calc="vat" oninput="spvCalculate(this)"></label></div>' +
      '<div class="spv-calcresults"><div>Coste real <b data-result="cost">88,00 €</b></div><div>Venta sin IVA <b data-result="sale">135,38 €</b></div><div>Beneficio bruto <b data-result="profit">47,38 €</b></div><div>Venta con IVA <b data-result="total">163,82 €</b></div></div><small>El descuento se aplica a la tarifa; el transporte se suma después. Margen calculado sobre el precio de venta sin IVA.</small></details>';
  }
  window.spvCalculate = function (input) {
    const root = input.closest('.spv-calculator');
    const field = name => root.querySelector('[data-calc="' + name + '"]');
    const values = ['rate','shipping','discount','margin','vat'].map(n => field(n).value === '' ? NaN : Number(field(n).value));
    const [rate, shipping, discount, margin, vat] = values;
    const valid = values.every(Number.isFinite) && rate >= 0 && shipping >= 0 && discount >= 0 && discount <= 100 && margin >= 0 && margin < 100 && vat >= 0 && vat <= 100;
    const cost = rate * (1 - discount / 100) + shipping, sale = cost / (1 - margin / 100);
    const output = { cost, sale, profit: sale-cost, total: sale*(1+vat/100) };
    Object.keys(output).forEach(k => { root.querySelector('[data-result="' + k + '"]').textContent = valid ? fmtEur(output[k]) : 'Revisa los valores'; });
  };

  // ── Acciones ─────────────────────────────────────────────────────────────────────────────────
  window.spvQ = function (v) {
    S.spQ = v;
    const pos = (document.getElementById('spv-q') || {}).selectionStart;
    keepScroll(() => render()); refocus('spv-q', pos);
  };
  window.spvPq = function (v) {
    S.spPq = v;
    const pos = (document.getElementById('spv-pq') || {}).selectionStart;
    keepScroll(() => render()); refocus('spv-pq', pos);
  };
  window.spvCat = function (id) { S.spCat = id || ''; S.spSection = ''; keepScroll(() => render()); };
  window.spvSection = function (value) { S.spSection = value || ''; S.spShow = 0; keepScroll(() => render()); };
  window.spvSelect = function (id) { S.spSel = String(id); S.spProd = null; S.spPq = ''; S.spAll = null; S.spErr = null; keepScroll(() => render()); };
  window.spvClose = function () { S.spSel = null; S.spProd = null; keepScroll(() => render()); };
  window.spvMode = function (m) { S.spMode = m; S.spShow = 0; keepScroll(() => render()); };
  window.spvShowMore = function () { S.spShow = (S.spShow || 60) + 60; keepScroll(() => render()); };
  window.spvProd = function (key) {
    if (!key) { S.spProd = null; keepScroll(() => render()); return; }
    const it = CAT.byKey[key]; if (!it) return;
    S.spProd = key; S.spSel = String(it.supplierId); S.spErr = null; keepScroll(() => render());
  };
  window.spvAddProduct = function (supplierId) {
    const p = projectOf(); const first = allProviders(p)[0];
    openForm({ supplierId: supplierId || S.spSel || (first && first.p.id) || '' });
  };
  window.spvEditProduct = function (key) {
    const it = CAT.byKey[key]; if (!it || !it.id) return;
    openForm({ id: it.id, supplierId: it.supplierId, name: it.name, section: it.section, price_text: it.priceText, dist_price_text: it.distPriceText, url: it.url, image: it.image, description: it.description, specs: it.specs });
  };
  window.spvDeleteProduct = async function (key) {
    const it = CAT.byKey[key]; if (!it || !it.id) return;
    if (!confirm('¿Eliminar «' + it.name + '» del catálogo?')) return;
    try {
      await supplierRequest('/' + encodeURIComponent(it.supplierId) + '/catalog/items/' + encodeURIComponent(it.id), { method: 'DELETE' });
      S.spProd = null; await reload(); keepScroll(() => render());
    } catch (e) { S.spErr = { id: 'p:' + key, msg: e.message || 'No se ha podido eliminar.' }; keepScroll(() => render()); }
  };
  window.spvFillFromPage = async function (key) {
    const it = CAT.byKey[key]; if (!it || !it.id || !it.url) return;
    const btn = document.getElementById('spv-fill'); if (btn) { btn.disabled = true; btn.lastChild.textContent = 'Leyendo…'; }
    try {
      const r = await supplierRequest('/catalog/import', { method: 'POST', body: JSON.stringify({ url: it.url }) });
      const d = r.product || {};
      const body = {};
      if (d.description && !it.description) body.description = d.description;
      if (d.specs && !it.specs) body.specs = d.specs;
      if (d.image && !it.image) body.image = d.image;
      if (d.priceText && !it.priceText) body.price_text = d.priceText;
      if (!Object.keys(body).length) throw new Error('No he encontrado datos nuevos en su página.');
      await supplierRequest('/' + encodeURIComponent(it.supplierId) + '/catalog/items/' + encodeURIComponent(it.id), { method: 'PUT', body: JSON.stringify(body) });
      S.spErr = null; await reload();
      const again = CAT.items.find((x) => x.id === it.id); S.spProd = again ? again.key : null;
    } catch (e) { S.spErr = { id: 'p:' + key, msg: e.message || 'No se ha podido leer su página.' }; }
    keepScroll(() => render());
  };
  window.spvShowAll = function (id) { S.spAll = id; keepScroll(() => render()); };
  window.spvNewOrder = function (id) {
    const p = projectOf();
    const e = allProviders(p).find((x) => String(x.p.id) === String(id));
    setView('pedidos');
    if (typeof openNewOrder === 'function') {
      openNewOrder();
      if (e && S._orderDraft) { S._orderDraft.supplierName = e.p.name; S._orderDraft.categoryName = e.cat.name; render(); }
    }
  };
  window.spvSync = async function (id) {
    if (S.spSync) return;
    S.spSync = String(id); S.spErr = null; keepScroll(() => render());
    try {
      const r = await supplierRequest('/' + encodeURIComponent(id) + '/catalog/sync', { method: 'POST', body: '{}' });
      await loadSupplierDirectory();
      CAT.ready = null; await loadCatalog(true);
      S.spSync = null;
      S.spAll = null;
      keepScroll(() => render());
      return r;
    } catch (e) {
      S.spSync = null; S.spErr = { id: String(id), msg: e.message || 'No se ha podido leer la web.' };
      try { await loadSupplierDirectory(); } catch (e2) { /* se mantiene el error */ }
      keepScroll(() => render());
    }
  };
  window.spvReload = async function () { await reload(); if (S.proj && S.proj.type === 'proveedor' && S.view !== 'pedidos') keepScroll(() => render()); };
})();

/* Catálogo editorial: enlaces públicos verificados; no sustituye los datos almacenados. */
(function(){
'use strict';
const original = window.ligrowSuppliersView;
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const providers = {
  realisaprint:{name:'Realisaprint',url:'https://www.realisaprint.es/todos-nuestros-productos.php',description:'Imprenta y señalización para profesionales'},
  rotulowcost:{name:'Rotulowcost',url:'https://www.rotulowcost.es/es/todos-nuestros-rotulos.html',description:'Rótulos, banderolas y publicidad exterior'},
  dortex:{name:'Dortex',url:'https://www.dortex.es/',description:'Etiquetas textiles y cintas personalizadas'},
  ultima:{name:'Ultima Displays',url:'https://www.ultimadisplays.com/Products',description:'Expositores y soluciones para eventos'}
};
const items = [
 ['realisaprint','Tarjetas de visita','Impresión gráfica','Tarjetas personalizables para empresas.','https://www.realisaprint.es/impresion-tarjeteria-c305.html','🗂'],
 ['realisaprint','Flyers','Impresión gráfica','Volantes impresos con opciones de personalización.','https://www.realisaprint.es/impresion-flyer-r2.html','▤'],
 ['realisaprint','Catálogos y revistas','Impresión gráfica','Catálogos y revistas en diferentes encuadernaciones.','https://www.realisaprint.es/todos-nuestros-productos.php','▧'],
 ['realisaprint','Cartón pluma KAPA®plast 5 mm','Soportes rígidos','Panel ligero para impresión y comunicación visual.','https://www.realisaprint.es/placa-kapaplast-r2529.html','▱'],
 ['realisaprint','Paneles rígidos','Soportes rígidos','Opciones como PVC, aluminio y cartón pluma.','https://www.realisaprint.es/impresion-paneles-rigidos-c230.html','▰'],
 ['realisaprint','Adhesivos y etiquetas','Impresión gráfica','Vinilos, pegatinas y etiquetas impresas.','https://www.realisaprint.es/todos-nuestros-productos.php','◉'],
 ['rotulowcost','Banderola luminosa redonda','Rotulación','Banderola de dos caras para instalar perpendicular a la fachada.','https://www.rotulowcost.es/es/banderolas-luminosas-led-dos-caras/banderola-luminosa-redonda-dos-caras.html','◉'],
 ['rotulowcost','Banderolas luminosas LED','Rotulación','Soluciones de doble cara para fachadas.','https://www.rotulowcost.es/es/banderolas-luminosas-led-dos-caras.html','◉'],
 ['rotulowcost','Rótulos luminosos','Rotulación','Rótulos para comercios y espacios profesionales.','https://www.rotulowcost.es/es/todos-nuestros-rotulos.html','▣'],
 ['rotulowcost','Letras corpóreas','Rotulación','Letras para comunicar la identidad de un negocio.','https://www.rotulowcost.es/es/todos-nuestros-rotulos.html','Aa'],
 ['dortex','Etiquetas con logotipo','Etiquetas textiles','Etiquetas personalizadas para identificar productos y prendas.','https://www.dortex.es/etiquetas/logotipo.html','✂'],
 ['dortex','Etiquetas tejidas','Etiquetas textiles','Etiquetas textiles con diseño o logotipo.','https://www.dortex.es/etiquetas/tejida.html','⌁'],
 ['dortex','Etiquetas de cuidado','Etiquetas textiles','Etiquetas para composición e instrucciones de lavado.','https://www.dortex.es/etiquetas/etiquetas-de-cuidado.html','✂'],
 ['dortex','Etiquetas termoadhesivas','Etiquetas textiles','Transferencias DTF para aplicación sobre textiles.','https://www.dortex.es/etiquetas/termoadhesivas.html','◇'],
 ['ultima','Roll-up Mosquito','Displays y eventos','Expositor enrollable para eventos y espacios comerciales.','https://www.ultimadisplays.com/roller-banners','▯'],
 ['ultima','Roll-ups publicitarios','Displays y eventos','Gama de expositores enrollables y portátiles.','https://www.ultimadisplays.com/roller-banners','▯'],
 ['ultima','FastFrame™','Displays y eventos','Soluciones modulares de exposición.','https://www.ultimadisplays.com/brochures/ES/fastframe/index.html','▥'],
 ['ultima','Soluciones para ferias y eventos','Displays y eventos','Expositores, estructuras y soluciones de comunicación.','https://www.ultimadisplays.com/Products','▦']
].map((x,i)=>({id:i,provider:x[0],name:x[1],category:x[2],description:x[3],url:x[4],icon:x[5]}));
const photographs = {ultima:'https://res.cloudinary.com/ultima-displays/image/upload/c_scale%2Cdpr_3.0%2Cf_auto%2Cw_450/v1/Production/Misc/DisplayBanners-Header-86475',dortex:'https://www.dortex.com/uploads/vorlagen/stick-gruen-schwarz-v20240424144413.jpg'};
const state={q:'',cat:'Todos',supplier:'Todos',selected:null};
function redraw(){keepScroll(()=>render())}
function currency(n){return Number(n).toLocaleString('es-ES',{style:'currency',currency:'EUR'});}
window.lgShopFilter=function(type,value){state[type]=value;state.selected=null;redraw()};
window.lgShopSearch=function(value){state.q=value;const pos=value.length;redraw();setTimeout(()=>{let e=document.getElementById('lg-shop-search');if(e){e.focus();e.setSelectionRange(pos,pos)}},0)};
window.lgShopDetail=function(id){state.selected=id;redraw()};
window.lgShopSuppliers=function(){S.spMode='prov';redraw()};
window.lgShopCalc=function(el){const box=el.closest('.lg-calc'), get=k=>Number(box.querySelector('[data-input="'+k+'"]').value);const a=get('a'),b=get('b'),d=get('d'),m=get('m'),v=get('v');const ok=[...box.querySelectorAll('input')].every(x=>x.value!==''&&Number.isFinite(Number(x.value)))&&a>=0&&b>=0&&d>=0&&d<=100&&m>=0&&m<100&&v>=0&&v<=100;const cost=a*(1-d/100)+b, sale=cost/(1-m/100);['cost','sale','profit','total'].forEach((k,i)=>box.querySelector('[data-out="'+k+'"]').textContent=ok?currency([cost,sale,sale-cost,sale*(1+v/100)][i]):'Revisa los valores')};
function calc(){return '<details class="lg-calc"><summary><span>◫</span><div><b>Calculadora de rentabilidad</b><small>Calcula tus costes y precio de venta</small></div><strong>ABRIR CALCULADORA ＋</strong></summary><div class="lg-calc-body"><div class="lg-inputs">'+[['a','Tarifa proveedor (€)',100],['b','Transporte (€)',8],['d','Descuento (%)',20],['m','Margen sobre venta (%)',35],['v','IVA (%)',21]].map(x=>'<label>'+x[1]+'<input type="number" min="0" step="0.01" data-input="'+x[0]+'" value="'+x[2]+'" oninput="lgShopCalc(this)"></label>').join('')+'</div><div class="lg-results">'+[['cost','Coste real','88,00 €'],['sale','Venta sin IVA','135,38 €'],['profit','Beneficio bruto','47,38 €'],['total','Venta con IVA','163,82 €']].map(x=>'<div>'+x[1]+'<b data-out="'+x[0]+'">'+x[2]+'</b></div>').join('')+'</div><small>El descuento se aplica a la tarifa; el transporte se suma después. El margen se calcula sobre la venta sin IVA.</small></div></details>'}
function visual(it){const img=photographs[it.provider]; return '<div class="lg-photo lg-'+it.provider+'">'+(img?'<img src="'+h(img)+'" alt="" loading="lazy" onerror="this.remove()">':'<span class="lg-icon">'+h(it.icon)+'</span>')+'<span class="lg-photo-label">'+h(providers[it.provider].name)+'</span></div>'}
function product(it){return '<button class="lg-product" onclick="lgShopDetail('+it.id+')">'+visual(it)+'<span class="lg-product-body"><span class="lg-provider">'+h(providers[it.provider].name)+'</span><b>'+h(it.name)+'</b><span class="lg-category">'+h(it.category)+'</span><span class="lg-price">Consultar tarifa</span><span class="lg-product-link">Ver producto <span>↗</span></span></span></button>'}
function detail(it){const p=providers[it.provider];return '<div class="lg-overlay" onclick="if(event.target===this)lgShopDetail(null)"><section class="lg-dialog" role="dialog" aria-modal="true" aria-label="Ficha de producto"><button class="lg-close" onclick="lgShopDetail(null)" aria-label="Cerrar">×</button>'+visual(it)+'<div class="lg-detail"><span class="lg-eyebrow">'+h(it.category)+' / '+h(p.name)+'</span><h2>'+h(it.name)+'</h2><p>'+h(it.description)+'</p><div class="lg-info"><div>Proveedor <b>'+h(p.name)+'</b></div><div>Precio de compra <b>Consultar tarifa</b></div><div>Condiciones <b>Por configurar</b></div></div><a class="lg-main-link" href="'+h(it.url)+'" target="_blank" rel="noopener noreferrer">Consultar en la web del proveedor ↗</a><p class="lg-note">Información pública orientativa. Consulta la configuración, disponibilidad y precio actual en el proveedor.</p></div></section></div>'}
function shop(){const cats=['Todos',...new Set(items.map(i=>i.category))];const q=state.q.toLocaleLowerCase('es');const found=items.filter(i=>(state.cat==='Todos'||i.category===state.cat)&&(state.supplier==='Todos'||i.provider===state.supplier)&&[i.name,i.category,i.description,providers[i.provider].name].join(' ').toLocaleLowerCase('es').includes(q));const catBtns=cats.map(c=>'<button class="lg-chip '+(state.cat===c?'active':'')+'" onclick="lgShopFilter(\'cat\',\''+h(c)+'\')">'+h(c)+'</button>').join('');const supBtns=['Todos',...Object.keys(providers)].map(k=>'<button class="lg-supplier '+(state.supplier===k?'active':'')+'" onclick="lgShopFilter(\'supplier\',\''+k+'\')">'+(k==='Todos'?'Todos los proveedores':h(providers[k].name))+'</button>').join('');return '<div class="lg-shop"><div class="lg-top"><div><span class="lg-eyebrow">LIGROW / CENTRAL DE COMPRAS</span><h2>Tu catálogo, en un solo lugar<span>.</span></h2><p>Encuentra productos, explora proveedores y calcula tu margen.</p></div><button class="lg-directory" onclick="lgShopSuppliers()">Ver mis proveedores ↗</button></div><div class="lg-catalog-bar"><label class="lg-search"><span>⌕</span><input id="lg-shop-search" type="search" placeholder="Buscar productos, proveedores o servicios…" value="'+h(state.q)+'" oninput="lgShopSearch(this.value)"></label><div class="lg-tabs">'+catBtns+'</div></div><div class="lg-section-heading"><div><span class="lg-eyebrow">EXPLORAR POR PROVEEDOR</span><h3>Trabaja con tus marcas</h3></div><span>SELECCIÓN DE 4 PROVEEDORES</span></div><div class="lg-suppliers">'+supBtns+'</div><div class="lg-section-heading products"><div><span class="lg-eyebrow">CATÁLOGO SELECCIONADO</span><h3>Productos y soluciones</h3></div><span>'+found.length+' RESULTADOS</span></div><div class="lg-grid">'+(found.length?found.map(product).join(''):'<p class="lg-empty">No encontramos productos con esos filtros. Prueba otra búsqueda.</p>')+'</div><p class="lg-disclaimer">Selección inicial de páginas públicas, no un catálogo completo ni sincronizado. Las imágenes de Dortex y Ultima Displays ilustran sus gamas.</p>'+calc()+(state.selected!==null&&items[state.selected]?detail(items[state.selected]):'')+'</div>'}
window.ligrowSuppliersView=function(p){if(S.spMode==='prov')return original(p);return shop()};
})();
