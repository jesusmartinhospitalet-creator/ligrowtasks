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
    card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18"/>'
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
  const CAT = { items: [], ready: null, loading: false, byProv: {} };
  function indexCatalog() {
    const by = {};
    CAT.items.forEach((it) => { (by[it.supplierId] = by[it.supplierId] || { products: [], sections: [] })[it.kind === 'section' ? 'sections' : 'products'].push(it); });
    CAT.byProv = by;
  }
  async function loadCatalog(force) {
    if (CAT.loading || (!force && CAT.ready !== null)) return;
    CAT.loading = true;
    try {
      const r = await fetch('/api/suppliers/catalog', { credentials: 'same-origin' });
      if (r.ok) { const d = await r.json(); CAT.items = d.items || []; CAT.ready = d.ready !== false; indexCatalog(); }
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
    const hs = haystacks(p, entry).map((h) => ({ ...h, ws: stems(h.text) }));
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
        note + '</div>' +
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

  // ── Panel de detalle ─────────────────────────────────────────────────────────────────────────
  function panel(p, entry, terms) {
    const pr = entry.p; const cat = entry.cat; const id = String(pr.id);
    const data = CAT.byProv[pr.id] || { products: [], sections: [] };
    const q = norm(S.spPq || '');
    const pTerms = stems(S.spPq || '');
    const filt = (list) => (pTerms.length ? list.filter((it) => pTerms.every((t) => stems(it.name + ' ' + (it.section || '')).some((w) => termVariants(t).some((v) => w.startsWith(v))))) : list);
    const prods = filt(data.products);
    const web = providerWebsiteHtml ? providerWebsiteHtml(pr.website) : '';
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

    // Catálogo web
    const syncing = S.spSync === id;
    const status = pr.catalogSyncedAt ? 'Última sincronización: ' + esc(fmtDate(pr.catalogSyncedAt)) + (pr.catalogStatus ? ' · ' + esc(pr.catalogStatus) : '') : (pr.catalogStatus ? esc(pr.catalogStatus) : 'Aún no se ha leído su web.');
    const needsMig = CAT.ready === false;
    let webBody;
    if (!pr.website) webBody = '<p class="spv-muted">Añade la web del proveedor en «Editar» y podré leer sus productos y precios públicos.</p>';
    else if (needsMig) webBody = '<p class="spv-muted">El catálogo web aún no está activado en la base de datos. Ejecuta la migración <code>20261211_supplier_catalog.sql</code> en Supabase.</p>';
    else if (!data.products.length && !data.sections.length) webBody = '<p class="spv-muted">Todavía no hay productos leídos de la web.</p>';
    else {
      const items = prods.slice(0, S.spAll === id ? 400 : 12).map((it) => {
        const th = it.image ? '<span class="spv-th"><img src="' + esc(it.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add(\'noimg\');this.remove()"></span>' : '<span class="spv-th noimg"></span>';
        const tag = it.url ? 'a href="' + esc(it.url) + '" target="_blank" rel="noopener"' : 'div';
        const end = it.url ? 'a' : 'div';
        return '<' + tag + ' class="spv-prod">' + th + '<span class="spv-pt"><b>' + hl(it.name, pTerms) + '</b>' + (it.section ? '<small>' + esc(it.section) + '</small>' : '') + '</span>' + (it.priceText ? '<span class="spv-pp">' + esc(it.priceText) + '</span>' : '<span class="spv-pp none">Consultar</span>') + '</' + end + '>';
      }).join('');
      const more = prods.length > 12 && S.spAll !== id ? '<button type="button" class="spv-more" onclick="spvShowAll(\'' + esc(id) + '\')">Ver los ' + prods.length + ' productos</button>' : '';
      const secs = data.sections.length ? '<div class="spv-secs"><small>Secciones de su web</small><div>' + data.sections.slice(0, 40).map((s) => s.url ? '<a class="spv-tag" target="_blank" rel="noopener" href="' + esc(s.url) + '">' + hl(s.name, pTerms) + '</a>' : '<span class="spv-tag">' + esc(s.name) + '</span>').join('') + '</div></div>' : '';
      webBody = (data.products.length > 6 ? '<div class="spv-psearch">' + ico('search', 14) + '<input id="spv-pq" type="search" placeholder="Buscar en su catálogo…" value="' + esc(S.spPq || '') + '" oninput="spvPq(this.value)"></div>' : '') +
        (prods.length ? '<div class="spv-prods">' + items + '</div>' + more : (data.products.length ? '<p class="spv-muted">Ningún producto coincide con «' + esc(q) + '».</p>' : '<p class="spv-muted">No encontré productos con precio visible; sí estas secciones:</p>')) + secs;
    }
    const catSec = '<div class="spv-sec"><div class="spv-sech"><h4>' + ico('globe', 15) + 'Catálogo de su web</h4>' +
      (pr.website && !needsMig ? '<button type="button" class="spv-btn" ' + (syncing ? 'disabled' : '') + ' onclick="spvSync(\'' + esc(id) + '\')">' + ico('sync', 14) + (syncing ? 'Leyendo su web…' : (pr.catalogSyncedAt ? 'Actualizar' : 'Sincronizar catálogo')) + '</button>' : '') + '</div>' +
      '<p class="spv-stat' + (S.spErr && S.spErr.id === id ? ' err' : '') + '">' + (S.spErr && S.spErr.id === id ? esc(S.spErr.msg) : status) + '</p>' + webBody +
      '<p class="spv-fine">Solo se leen datos públicos de su web. Los precios de distribuidor (con login) no se pueden leer: anótalos en «Mis ventajas».</p></div>';

    const orders = ordersFor(p, pr);
    const ord = '<div class="spv-sec"><div class="spv-sech"><h4>' + ico('clock', 15) + 'Pedidos recientes</h4><button type="button" class="spv-btn ghost" onclick="spvNewOrder(\'' + esc(id) + '\')">' + ico('plus', 14) + 'Nuevo pedido</button></div>' +
      (orders.length ? '<ul class="spv-ord">' + orders.slice(0, 5).map((o) => '<li><span>' + esc(fmtDate(o.orderDate)) + '</span><b>' + esc(o.concept || 'Pedido') + '</b><em>' + (o.totalAmount ? esc(Number(o.totalAmount).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })) : '') + '</em></li>').join('') + '</ul>' + (orders.length > 5 ? '<p class="spv-fine">' + (orders.length - 5) + ' pedidos más en la pestaña Pedidos.</p>' : '') : '<p class="spv-muted">Todavía no has comprado a este proveedor.</p>') + '</div>';

    return '<div class="spv-ph">' + logo(pr, 'lg') + '<div class="spv-pht"><h3>' + esc(pr.name) + '</h3><span>' + esc(pr.type || 'Proveedor') + ' · ' + esc(cat.ico || '') + ' ' + esc(cat.name) + '</span></div>' +
      '<button type="button" class="spv-ib" onclick="spvClose()" aria-label="Cerrar">' + ico('x', 18) + '</button></div>' +
      '<div class="spv-pact"><button type="button" class="spv-btn" onclick="openEditProvider(\'' + esc(p.id) + '\',\'' + esc(cat.id) + '\',\'' + esc(id) + '\')">' + ico('edit', 14) + 'Editar</button>' +
      '<button type="button" class="spv-btn ghost danger" onclick="deleteProvider(\'' + esc(p.id) + '\',\'' + esc(cat.id) + '\',\'' + esc(id) + '\',event)">' + ico('trash', 14) + 'Eliminar</button></div>' +
      '<div class="spv-body">' + infoHtml + adv + rates + list + catSec + ord + '</div>';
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
    let list = entries.filter((e) => !active || e.cat.id === active).map((e) => ({ e, m: matchEntry(p, e, terms) })).filter((x) => x.m);
    if (terms.length) list.sort((a, b) => b.m.score - a.m.score);
    const sel = S.spSel && entries.find((e) => String(e.p.id) === S.spSel) ? S.spSel : null;
    const selEntry = sel ? entries.find((e) => String(e.p.id) === sel) : null;
    const catName = active ? ((p.cats || []).find((c) => c.id === active) || {}).name : '';

    let body;
    if (!entries.length) body = '<div class="spv-empty"><b>Aún no hay proveedores</b><span>Crea una categoría y añade tu primer proveedor.</span><button type="button" class="spv-new" data-provider-project="' + esc(p.id) + '" data-provider-category="' + esc((p.cats && p.cats[0] && p.cats[0].id) || '') + '">' + ico('plus', 16) + 'Añadir proveedor</button></div>';
    else if (!list.length) body = '<div class="spv-empty"><b>Ningún proveedor coincide con «' + esc(S.spQ) + '»</b><span>Prueba con otra palabra' + (catName ? ' o busca en todas las categorías.' : '.') + '</span>' + (catName ? '<button type="button" class="spv-btn" onclick="spvCat(\'\')">Buscar en todas</button>' : '') + '</div>';
    else body = '<div class="spv-list">' + list.map((x) => row(p, x.e, sel, terms, x.m)).join('') + '</div>';

    const count = list.length;
    const head = '<div class="spv-card"><div class="spv-bar"><label class="spv-search">' + ico('search', 18) +
      '<input id="spv-q" type="search" autocomplete="off" placeholder="Buscar proveedor, producto o servicio… (p. ej. tarjetas, cintas, flyers)" value="' + esc(S.spQ || '') + '" oninput="spvQ(this.value)" onkeydown="if(event.key===\'Escape\'){spvQ(\'\');}">' +
      (S.spQ ? '<button type="button" class="spv-clear" onclick="spvQ(\'\')" aria-label="Borrar búsqueda">' + ico('x', 15) + '</button>' : '') + '</label>' +
      '</div>' +
      chips(p, active) +
      '<div class="spv-count">' + (terms.length ? count + (count === 1 ? ' resultado' : ' resultados') + ' para «' + esc(S.spQ) + '»' : count + (count === 1 ? ' proveedor' : ' proveedores') + (catName ? ' en ' + esc(catName) : '')) + '</div>' + body + '</div>';

    const side = selEntry ? '<div class="spv-backdrop" onclick="spvClose()"></div><aside class="spv-panel" aria-label="Ficha del proveedor">' + panel(p, selEntry, terms) + '</aside>' : '';
    return '<div class="spv' + (selEntry ? ' has-panel' : '') + '"><div class="spv-main-col">' + head + '</div>' + side + '</div>';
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
  window.spvCat = function (id) { S.spCat = id || ''; keepScroll(() => render()); };
  window.spvSelect = function (id) { S.spSel = String(id); S.spPq = ''; S.spAll = null; S.spErr = null; keepScroll(() => render()); };
  window.spvClose = function () { S.spSel = null; keepScroll(() => render()); };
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
  window.spvReload = function () { CAT.ready = null; return loadCatalog(true); };
})();
