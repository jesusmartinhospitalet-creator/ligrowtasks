/* Ligrow Tasks · Facturación emitida
 *
 * - El cálculo (base, IVA, IRPF, total, numeración) vive en invoice-calc.js, el MISMO código que usa el servidor.
 * - Almacén (INV): facturas, clientes de facturación y ajustes del emisor, guardados en SUPABASE a través de
 *   /api/invoicing (tablas invoice_settings, invoice_customers e invoices). El navegador solo conserva una copia
 *   local de apoyo. Cada cambio se envía por diferencias (solo lo modificado) y, si falla, se avisa: nunca se
 *   da por guardado algo que el servidor ha rechazado.
 * - Vistas: Facturas, Clientes y Ajustes (sección «Facturas» del menú) + vista previa/PDF + editor.
 * - ops: operaciones con validación que usan tanto la interfaz como el asistente de IA.
 */
(function (root) {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined' || !window.LigrowInvoiceCalc) return;

  const calc = window.LigrowInvoiceCalc;
  const { r2, r4, buildLine, computeTotals, recomputeLine, nextNumber, validDate, addDays, todayISO } = calc;
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  // ══ Almacén ═════════════════════════════════════════════════════════════════════════════════════
  const STORE_KEY = 'ligrow_invoicing_v2';
  const API = '/api/invoicing';
  const STATUSES = ['borrador', 'emitida', 'cobrada', 'anulada'];
  const STATUS_LABEL = { borrador: 'Borrador', emitida: 'Emitida', cobrada: 'Cobrada', anulada: 'Anulada' };

  const defaultSettings = () => ({
    companyName: '', taxId: '', taxIdLabel: 'NIF', address: '', postalCode: '', city: '', country: 'España',
    email: '', phone: '', website: '', iban: '', bankName: '', series: '', startNumber: 1, defaultVatRate: 21,
    defaultIrpfRate: 0, paymentDays: 30, paymentMethod: 'Transferencia bancaria', footerNote: '', invoiceLanguage: 'ca'
  });

  // storage: 'supabase' | 'memory' (solo desarrollo local) | '' (aún sin saber) · error: último fallo al guardar/cargar
  const INV = { invoices: [], customers: [], settings: defaultSettings(), loaded: false, storage: '', error: '', errorCode: '', files: [], filesReady: true };
  let saveChain = Promise.resolve(true);
  let loadPromise = null;
  // Lo último que se sabe que tiene el servidor (id → JSON) para enviar solo lo que cambia.
  // Se guarda también en el navegador: así, al recargar, solo cuenta como «pendiente» lo que de verdad se editó sin
  // llegar a Supabase (y no se vuelven a subir copias antiguas que ya se borraron en el servidor).
  const SYNC_KEY = 'ligrow_invoicing_synced_v1';
  const synced = { invoices: new Map(), customers: new Map(), settings: '', known: false };

  const esc = (v) => (typeof escapeHtml === 'function' ? escapeHtml(String(v == null ? '' : v)) : String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const norm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const sig = (o) => JSON.stringify(o);
  const eur = (n) => (typeof fmtEUR === 'function' ? fmtEUR(n, true) : r2(n).toFixed(2).replace('.', ',') + ' €');
  const eurUnit = (n) => { const v = r4(n); const s = (Math.abs(v - r2(v)) < 1e-9 ? v.toFixed(2) : String(v)).replace('.', ','); return s + ' €'; };
  const fmtDate = (iso) => (validDate(iso) ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : iso || '');
  const num = (n) => String(r2(n).toFixed(2)).replace('.', ',');
  const isAdmin = () => !S.currentUser || S.currentUser.role === 'admin';

  function applyPayload(p) {
    if (!p || typeof p !== 'object') return false;
    INV.invoices = Array.isArray(p.invoices) ? p.invoices : [];
    INV.customers = Array.isArray(p.customers) ? p.customers : [];
    INV.settings = Object.assign(defaultSettings(), p.settings || {});
    return true;
  }
  const payload = () => ({ invoices: INV.invoices, customers: INV.customers, settings: INV.settings });

  // Copia local de apoyo (para ver algo si el servidor no responde); la fuente de verdad es Supabase.
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) applyPayload(JSON.parse(raw));
  } catch (e) { /* sin copia local */ }

  try {
    const raw = localStorage.getItem(SYNC_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      synced.invoices = new Map(p.invoices || []);
      synced.customers = new Map(p.customers || []);
      synced.settings = p.settings || '';
      synced.known = true;
    }
  } catch (e) { /* sin registro local */ }

  function persistSynced() {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify({ invoices: [...synced.invoices], customers: [...synced.customers], settings: synced.settings })); } catch (e) { /* */ }
  }

  function saveLocal() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(payload())); } catch (e) { /* almacenamiento lleno o bloqueado */ }
  }

  function markSynced() {
    synced.invoices = new Map(INV.invoices.map((i) => [i.id, sig(i)]));
    synced.customers = new Map(INV.customers.map((c) => [c.id, sig(c)]));
    synced.settings = sig(INV.settings);
    synced.known = true;
    persistSynced();
  }

  const pendingChanges = () => INV.invoices.some((i) => synced.invoices.get(i.id) !== sig(i)) ||
    INV.customers.some((c) => synced.customers.get(c.id) !== sig(c)) ||
    synced.settings !== sig(INV.settings) ||
    [...synced.invoices.keys()].some((id) => !INV.invoices.some((i) => i.id === id)) ||
    [...synced.customers.keys()].some((id) => !INV.customers.some((c) => c.id === id));

  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(API + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      return { ok: false, status: 0, message: 'No se ha podido conectar con el servidor.' };
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, code: data && data.error, message: (data && data.message) || 'Error ' + res.status + ' del servidor.' };
    return { ok: true, status: res.status, data };
  }

  /** Envía a Supabase lo que haya cambiado (clientes → ajustes → facturas → borrados). Devuelve true si todo quedó guardado. */
  async function flush() {
    if (window.location.protocol === 'file:') return true;
    const errors = [];
    let errorCode = '';
    const run = async (promise, onOk) => { const r = await promise; if (r.ok) onOk(r); else { errors.push(r.message); errorCode = errorCode || r.code || ''; } return r.ok; };
    for (const c of INV.customers) {
      const s = sig(c);
      if (synced.customers.get(c.id) !== s) await run(call('PUT', '/customers/' + encodeURIComponent(c.id), c), () => synced.customers.set(c.id, s));
    }
    if (synced.settings !== sig(INV.settings)) {
      const s = sig(INV.settings);
      await run(call('PUT', '/settings', INV.settings), () => { synced.settings = s; });
    }
    for (const i of INV.invoices) {
      const s = sig(i);
      if (synced.invoices.get(i.id) !== s) await run(call('PUT', '/invoices/' + encodeURIComponent(i.id), i), () => synced.invoices.set(i.id, s));
    }
    for (const id of [...synced.invoices.keys()]) {
      if (!INV.invoices.some((i) => i.id === id)) await run(call('DELETE', '/invoices/' + encodeURIComponent(id)), () => synced.invoices.delete(id));
    }
    for (const id of [...synced.customers.keys()]) {
      if (!INV.customers.some((c) => c.id === id)) await run(call('DELETE', '/customers/' + encodeURIComponent(id)), () => synced.customers.delete(id));
    }
    INV.error = errors[0] || '';
    INV.errorCode = errors.length ? errorCode : '';
    persistSynced();
    return !errors.length;
  }

  /** Guarda (copia local + Supabase, en orden). Devuelve una promesa con true si quedó guardado en Supabase. */
  function save() {
    saveLocal();
    saveChain = saveChain.then(flush, flush);
    return saveChain.then((ok) => { if (!ok) refreshBanner(); return ok; });
  }

  /** Lee de Supabase (fuente de verdad entre dispositivos). Antes envía lo pendiente para no perderlo. */
  function load(force) {
    if (window.location.protocol === 'file:') { INV.loaded = true; return Promise.resolve(); }
    if (loadPromise && !force) return loadPromise;
    loadPromise = (async () => {
      await saveChain.catch(() => false);
      const r = await call('GET', '');
      INV.loaded = true;
      if (!r.ok) {
        if (r.status !== 401 && r.status !== 403) { INV.error = r.message; INV.errorCode = r.code || ''; }
        refreshView();
        return;
      }
      INV.storage = r.data.storage || '';
      INV.files = Array.isArray(r.data.files) ? r.data.files : [];
      INV.filesReady = r.data.filesReady !== false;
      // Primera vez con este control: manda el servidor. Lo que solo existiera en este navegador se guarda aparte.
      if (!synced.known) {
        const serverIds = new Set((r.data.invoices || []).map((i) => i.id));
        const orphans = INV.invoices.filter((i) => !serverIds.has(i.id));
        if (orphans.length) { try { localStorage.setItem('ligrow_invoicing_backup_v1', JSON.stringify({ at: new Date().toISOString(), invoices: orphans })); } catch (e) { /* */ } }
      }
      const pending = synced.known && pendingChanges();
      if (pending) { await flush(); refreshView(); return; } // hay cambios locales sin enviar: se conservan
      const before = sig(payload());
      // Ajustes rellenados en este navegador mientras el servidor no guardaba: no se pisan con unos vacíos.
      const serverSettings = r.data.settings || {};
      const keepLocalSettings = !serverSettings.companyName && !!INV.settings.companyName;
      applyPayload({ invoices: r.data.invoices, customers: r.data.customers, settings: keepLocalSettings ? INV.settings : serverSettings });
      markSynced();
      if (keepLocalSettings) { synced.settings = ''; await flush(); }
      saveLocal();
      INV.error = '';
      INV.errorCode = '';
      if (sig(payload()) !== before || INV.storage === 'memory') refreshView();
    })().catch(() => { INV.loaded = true; }).finally(() => { setTimeout(() => { loadPromise = null; }, 4000); });
    return loadPromise;
  }

  function refreshView() {
    if (typeof S !== 'undefined' && (S.navView === 'facturas' || S.navView === 'dashboard') && !overlay) render();
  }
  function refreshBanner() {
    if (typeof S !== 'undefined' && S.navView === 'facturas' && !overlay) render();
  }

  // ══ Operaciones (usadas por la interfaz y por el asistente) ══════════════════════════════════════════
  const ISSUER_REQUIRED = [['companyName', 'nombre o razón social'], ['taxId', 'NIF/CIF'], ['address', 'dirección'], ['postalCode', 'código postal'], ['city', 'población']];
  const CUSTOMER_REQUIRED = [['name', 'nombre o razón social'], ['taxId', 'NIF/CIF/NIE'], ['address', 'dirección'], ['postalCode', 'código postal'], ['city', 'población']];
  const missing = (obj, spec) => spec.filter(([k]) => !String((obj && obj[k]) || '').trim()).map(([, label]) => label);

  const findCustomer = (ref) => {
    const q = norm(ref);
    if (!q) return { ok: false, error: 'Indica el cliente.' };
    const by = (fn) => INV.customers.filter(fn);
    let hit = by((c) => c.id === ref || norm(c.taxId) === q);
    if (hit.length === 1) return { ok: true, value: hit[0] };
    hit = by((c) => norm(c.name) === q);
    if (hit.length === 1) return { ok: true, value: hit[0] };
    hit = by((c) => norm(c.name).includes(q) || norm(c.taxId).includes(q));
    if (hit.length === 1) return { ok: true, value: hit[0] };
    if (hit.length > 1) return { ok: false, error: 'Hay varios clientes que coinciden con «' + ref + '». Pregunta cuál.', candidates: hit.slice(0, 8).map((c) => c.name + ' (' + c.taxId + ')') };
    return { ok: false, error: 'No hay ningún cliente de facturación «' + ref + '».', candidates: INV.customers.slice(0, 8).map((c) => c.name) };
  };

  const findInvoice = (ref) => {
    const q = norm(ref);
    if (!q) return { ok: false, error: 'Indica la factura (número o id).' };
    let hit = INV.invoices.filter((i) => i.id === ref || norm(i.number) === q);
    if (hit.length === 1) return { ok: true, value: hit[0] };
    hit = INV.invoices.filter((i) => norm(i.number).includes(q) || norm(i.customer && i.customer.name).includes(q));
    if (hit.length === 1) return { ok: true, value: hit[0] };
    if (hit.length > 1) return { ok: false, error: 'Hay varias facturas que coinciden con «' + ref + '». Pregunta cuál.', candidates: hit.slice(0, 8).map((i) => i.number + ' · ' + (i.customer && i.customer.name)) };
    return { ok: false, error: 'No encuentro la factura «' + ref + '».', candidates: INV.invoices.slice(0, 8).map((i) => i.number) };
  };

  // «Cliente de Ligrow» = proyecto de tipo cliente de la barra lateral. Cada factura, cliente de facturación y pedido
  // a proveedor puede asignarse a uno (así se ve por cliente lo que se factura y lo que se compra para él).
  const clients = () => (typeof DATA !== 'undefined' && Array.isArray(DATA) ? DATA.filter((p) => p.type === 'cliente') : []);
  const clientById = (id) => clients().find((c) => c.id === id) || null;
  const clientName = (id) => { const c = clientById(id); return c ? c.name : ''; };
  const findClient = (ref) => {
    const q = norm(ref);
    if (!q) return { ok: false, error: 'Indica el cliente.' };
    const list = clients();
    let hit = list.filter((c) => c.id === ref || norm(c.name) === q);
    if (hit.length === 1) return { ok: true, value: hit[0] };
    hit = list.filter((c) => norm(c.name).includes(q) || norm(c.initials) === q);
    if (hit.length === 1) return { ok: true, value: hit[0] };
    if (hit.length > 1) return { ok: false, error: 'Hay varios clientes que coinciden con «' + ref + '». Pregunta cuál.', candidates: hit.map((c) => c.name) };
    return { ok: false, error: 'No existe el cliente «' + ref + '» en la app.', candidates: list.map((c) => c.name) };
  };
  const customerSnapshot = (c) => ({ id: c.id, name: c.name, taxId: c.taxId, address: c.address, postalCode: c.postalCode, city: c.city, province: c.province || '', country: c.country || 'España', email: c.email || '', phone: c.phone || '' });
  const issuerSnapshot = () => ({ companyName: INV.settings.companyName, taxId: INV.settings.taxId, taxIdLabel: INV.settings.taxIdLabel || 'NIF', language: INV.settings.invoiceLanguage || 'ca', address: INV.settings.address, postalCode: INV.settings.postalCode, city: INV.settings.city, country: INV.settings.country, email: INV.settings.email, phone: INV.settings.phone, website: INV.settings.website });

  function recalc(inv) {
    const t = computeTotals(inv.lines, inv.irpfRate);
    inv.subtotal = t.subtotal;
    inv.vatBreakdown = t.vatBreakdown;
    inv.vatTotal = t.vatTotal;
    inv.irpf = t.irpf;
    inv.total = t.total;
    return inv;
  }

  function checkInvoiceInput(input, current) {
    const date = input.date !== undefined ? input.date : (current && current.date) || todayISO();
    if (!validDate(date)) throw new Error('Fecha no válida «' + date + '». Usa AAAA-MM-DD.');
    if (input.dueDate && !validDate(input.dueDate)) throw new Error('Vencimiento no válido «' + input.dueDate + '».');
    if (input.paidDate && !validDate(input.paidDate)) throw new Error('Fecha de cobro no válida.');
    if (input.vatRate !== undefined && (!isNum(Number(input.vatRate)) || input.vatRate < 0 || input.vatRate > 100)) throw new Error('IVA no válido.');
    if (input.irpfRate !== undefined && (!isNum(Number(input.irpfRate)) || input.irpfRate < 0 || input.irpfRate > 60)) throw new Error('IRPF no válido.');
    if (input.status !== undefined && !STATUSES.includes(input.status)) throw new Error('Estado no válido. Valores: ' + STATUSES.join(', ') + '.');
    return date;
  }

  /** Crea (sin guardar) una factura validada y calculada. Lanza Error con un mensaje claro si falta algo. */
  function buildInvoice(input) {
    const faltanEmisor = missing(INV.settings, ISSUER_REQUIRED);
    if (faltanEmisor.length) {
      const e = new Error('Faltan datos del emisor para poder facturar: ' + faltanEmisor.join(', ') + '. Pídeselos al usuario y guárdalos con update_invoice_settings.');
      e.code = 'issuer_incomplete';
      throw e;
    }
    let c = input.customerObj;
    if (!c) {
      const f = findCustomer(input.customer);
      if (!f.ok) { const e = new Error(f.error); e.candidates = f.candidates; throw e; }
      c = f.value;
    }
    const faltanCliente = missing(c, CUSTOMER_REQUIRED);
    if (faltanCliente.length) {
      const e = new Error('Al cliente «' + c.name + '» le faltan datos: ' + faltanCliente.join(', ') + '. Pídeselos al usuario y complétalos con update_customer.');
      e.code = 'customer_incomplete';
      throw e;
    }
    if (typeof input.includesVat !== 'boolean') throw new Error('Indica si los importes incluyen IVA (amounts_include_vat).');
    if (!Array.isArray(input.lines) || !input.lines.length) throw new Error('La factura necesita al menos una línea.');
    const date = checkInvoiceInput(input);
    const vatRate = input.vatRate !== undefined ? Number(input.vatRate) : Number(INV.settings.defaultVatRate);
    const irpfRate = input.irpfRate !== undefined ? Number(input.irpfRate) : Number(INV.settings.defaultIrpfRate || 0);
    const lines = input.lines.map((l) => buildLine(l, { includesVat: input.includesVat, vatRate }));
    const status = input.status || 'emitida';
    const series = String(INV.settings.series || '').trim();
    const now = new Date().toISOString();
    // Número propio solo para registrar una factura ya emitida fuera de la app (p. ej. la 104); debe ser único.
    let number = String(input.number == null ? '' : input.number).trim();
    if (number) {
      if (number.length > 40) throw new Error('El número de factura es demasiado largo.');
      if (INV.invoices.some((i) => String(i.number) === number)) throw new Error('Ya existe una factura con el número ' + number + '.');
    } else {
      number = nextNumber(INV.invoices, series, date, INV.settings.startNumber);
    }
    const inv = {
      id: uid('inv_'),
      number,
      series,
      status,
      date,
      dueDate: input.dueDate || addDays(date, INV.settings.paymentDays),
      paidDate: status === 'cobrada' ? input.paidDate || todayISO() : '',
      customerId: c.id,
      projectId: input.projectId !== undefined ? String(input.projectId || '') : (c.projectId || ''),
      customer: customerSnapshot(c),
      issuer: issuerSnapshot(),
      lines,
      vatRate,
      irpfRate,
      paymentMethod: input.paymentMethod || INV.settings.paymentMethod || '',
      iban: INV.settings.iban || '',
      bankName: INV.settings.bankName || '',
      reference: input.reference || '',
      notes: input.notes || '',
      footerNote: INV.settings.footerNote || '',
      createdAt: now,
      updatedAt: now,
      createdBy: (S.currentUser && S.currentUser.name) || ''
    };
    return recalc(inv);
  }

  const summary = (inv) => ({
    id: inv.id,
    number: inv.number,
    status: inv.status,
    date: inv.date,
    due_date: inv.dueDate,
    paid_date: inv.paidDate || null,
    customer: inv.customer && inv.customer.name,
    customer_tax_id: inv.customer && inv.customer.taxId,
    client: clientName(inv.projectId) || null,
    attachments: INV.files.filter((f) => f.invoiceId === inv.id).map((f) => f.name),
    lines: inv.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit_price_net: l.unitPrice, vat_rate: l.vatRate, net: l.net, vat: l.vat, total: l.total })),
    subtotal: inv.subtotal,
    vat: inv.vatBreakdown.map((b) => ({ rate: b.rate, base: b.base, vat: b.vat })),
    vat_total: inv.vatTotal,
    irpf: inv.irpf,
    total: inv.total,
    payment_method: inv.paymentMethod,
    reference: inv.reference || null,
    notes: inv.notes || null
  });

  const ops = {
    findCustomer, findInvoice, buildInvoice, summary, recalc, missingIssuer: () => missing(INV.settings, ISSUER_REQUIRED), missingCustomer: (c) => missing(c, CUSTOMER_REQUIRED),
    findClient, clientName,
    attachFile: (invoiceId, file) => uploadFileData(invoiceId, file),
    filesOf: (invoiceId) => INV.files.filter((f) => f.invoiceId === invoiceId),
    snapshot: () => clone(payload()),
    restore: (snap) => { applyPayload(snap); return save(); },
    addInvoice(inv) { INV.invoices.unshift(inv); return save(); },
    removeInvoice(id) { INV.invoices = INV.invoices.filter((i) => i.id !== id); return save(); },
    addCustomer(data) {
      const c = Object.assign({ id: uid('cus_'), country: 'España', createdAt: new Date().toISOString() }, data);
      INV.customers.push(c);
      return c;
    },
    save,
    load,
    error: () => INV.error
  };

  // ══ Documento de factura (HTML) ════════════════════════════════════════════════════════════════════
  // Diseño de la plantilla de Ligrow: minimalista, tipografía espaciada, filas finas y etiquetas en catalán
  // (o castellano, según los ajustes). Cifras como en la plantilla: «950», «199.50», «-142.50», «1007€».
  const LABELS = {
    ca: { to: 'FACTURA A:', no: 'FACTURA Nº', desc: 'DESCRIPCIÓ DELS SERVEIS PRESTATS', total: 'TOTAL', base: 'Base', vat: 'IVA', irpf: 'IRPF', billing: 'DADES DE FACTURACIÓ', account: 'Compte', taxId: 'NIF', ref: 'Ref.', cancelled: 'ANUL·LADA' },
    es: { to: 'FACTURA A:', no: 'FACTURA Nº', desc: 'DESCRIPCIÓN DE LOS SERVICIOS PRESTADOS', total: 'TOTAL', base: 'Base', vat: 'IVA', irpf: 'IRPF', billing: 'DATOS DE FACTURACIÓN', account: 'Cuenta', taxId: 'NIF', ref: 'Ref.', cancelled: 'ANULADA' }
  };

  const DOC_CSS = `
.inv-doc{--ink:#3a3a3a;--rule:#4d4d4d;width:210mm;max-width:100%;min-height:297mm;margin:0 auto;background:#fff;color:var(--ink);font-family:'Montserrat','DM Sans',system-ui,sans-serif;font-size:3.55mm;line-height:1.7;letter-spacing:.14em;padding:58mm 17mm 16mm;box-sizing:border-box;position:relative;display:flex;flex-direction:column}
.inv-doc *{box-sizing:border-box}
.inv-doc h4{margin:0 0 3mm;font-size:3.5mm;font-weight:700;letter-spacing:.17em;text-transform:uppercase;line-height:1.4}
.inv-doc p{margin:0}
.inv-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10mm}
.inv-to p{line-height:1.75}
.inv-no{text-align:right;padding-top:5mm}
.inv-no .n{font-size:3.6mm;font-weight:700;margin:2mm 0 3mm}
.inv-no .d{margin-top:1mm}
.inv-no .r{margin-top:1.5mm;font-size:3mm;letter-spacing:.1em}
.inv-rule{border:0;border-top:.3mm solid var(--rule);margin:0}
.inv-dhead{display:flex;justify-content:space-between;align-items:center;gap:8mm;font-weight:700;font-size:3.5mm;letter-spacing:.17em;padding:5.5mm 1mm 5.5mm 0;margin-top:9mm;border-top:.3mm solid var(--rule);border-bottom:.3mm solid var(--rule)}
.inv-lines{padding:6mm 1mm 4mm 0;min-height:62mm}
.inv-line{display:flex;justify-content:space-between;gap:8mm;margin-bottom:4mm}
.inv-line-d{flex:1}
.inv-line-d small{display:block;font-size:3mm;letter-spacing:.1em;opacity:.8}
.inv-line-a{white-space:nowrap;text-align:right}
.inv-totals{border-top:.3mm solid var(--rule);margin-top:8mm;padding-top:5mm;display:flex;flex-direction:column;align-items:flex-end}
.inv-trow{display:flex;gap:7mm;justify-content:flex-end;width:100%;padding:1.6mm 0}
.inv-trow span:first-child{flex:1;text-align:right}
.inv-trow span:last-child{min-width:26mm;text-align:right}
.inv-grand{border-top:.3mm solid var(--rule);margin-top:3.5mm;padding-top:4mm;font-weight:700;font-size:5.4mm;letter-spacing:.14em}
.inv-bill{margin-top:15mm}
.inv-notes{margin-top:9mm;font-size:3.1mm;letter-spacing:.08em;opacity:.85}
.inv-grow{flex:1}
.inv-foot{margin-top:10mm;font-size:2.8mm;letter-spacing:.08em;opacity:.7}
.inv-watermark{position:absolute;top:44%;left:50%;transform:translate(-50%,-50%) rotate(-24deg);font-weight:800;font-size:26mm;letter-spacing:.1em;color:rgba(197,48,48,.12);pointer-events:none;white-space:nowrap}
@media print{.inv-doc{box-shadow:none;margin:0}}
`;
  const FONT_LINK = 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;700&display=swap';

  /** Cifras como en la plantilla: enteros sin decimales y decimales con punto. */
  const amt = (n) => { const v = r2(n); return Number.isInteger(v) ? String(v) : v.toFixed(2); };
  const dmy = (iso) => (validDate(iso) ? Number(iso.slice(8, 10)) + '/' + Number(iso.slice(5, 7)) + '/' + iso.slice(0, 4) : iso || '');
  const fmtIban = (v) => String(v || '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
  const nl = (v) => esc(v).replace(/\n/g, '<br>');

  function invoiceHtml(inv) {
    const lang = LABELS[(inv.issuer && inv.issuer.language) || INV.settings.invoiceLanguage] || LABELS.ca;
    const iss = inv.issuer || {};
    const cus = inv.customer || {};
    const showAmounts = inv.lines.length > 1 || inv.lines.some((l) => Number(l.quantity) !== 1);
    const lines = inv.lines.map((l) => '<div class="inv-line"><div class="inv-line-d">' + nl(l.description) +
      (Number(l.quantity) !== 1 ? '<small>' + esc(String(l.quantity).replace('.', ',')) + ' × ' + esc(amt(l.unitPrice)) + ' €</small>' : '') + '</div>' +
      (showAmounts ? '<div class="inv-line-a">' + amt(l.net) + '</div>' : '') + '</div>').join('');
    const vatRows = (inv.vatBreakdown || []).map((b) => '<div class="inv-trow"><span>' + lang.vat + ' (' + amt(b.rate) + '%)</span><span>' + amt(b.vat) + '</span></div>').join('');
    const toLines = [cus.name, cus.address, [cus.postalCode, cus.city].filter(Boolean).join(' '), cus.taxId ? lang.taxId + ': ' + cus.taxId : ''].filter(Boolean).map(esc).join('<br>');
    const billLines = [iss.companyName || iss.name, iss.taxId ? (iss.taxIdLabel || 'NIF') + ' ' + iss.taxId : '', iss.address, [iss.city, iss.postalCode].filter(Boolean).join(' - '), inv.bankName ? lang.account + ' ' + inv.bankName : '', fmtIban(inv.iban)].filter(Boolean).map(esc).join('<br>');
    return '<div class="inv-doc">' +
      (inv.status === 'anulada' ? '<div class="inv-watermark">' + lang.cancelled + '</div>' : '') +
      '<div class="inv-top"><div class="inv-to"><h4>' + lang.to + '</h4><p>' + toLines + '</p></div>' +
      '<div class="inv-no"><h4>' + lang.no + '</h4><div class="n">' + esc(inv.number) + '</div><div class="d">' + dmy(inv.date) + '</div>' + (inv.reference ? '<div class="r">' + lang.ref + ' ' + esc(inv.reference) + '</div>' : '') + '</div></div>' +
      '<div class="inv-dhead"><span>' + lang.desc + '</span><span>' + lang.total + '</span></div>' +
      '<div class="inv-lines">' + lines + '</div>' +
      '<div class="inv-totals"><div class="inv-trow"><span>' + lang.base + '</span><span>' + amt(inv.subtotal) + '</span></div>' + vatRows +
      (inv.irpf ? '<div class="inv-trow"><span>' + lang.irpf + ' (' + amt(inv.irpfRate) + '%)</span><span>-' + amt(inv.irpf) + '</span></div>' : '') +
      '<div class="inv-trow inv-grand"><span>' + lang.total + '</span><span>' + amt(inv.total) + '€</span></div></div>' +
      '<div class="inv-bill"><h4>' + lang.billing + '</h4><p>' + billLines + '</p></div>' +
      (inv.notes ? '<div class="inv-notes">' + nl(inv.notes) + '</div>' : '') +
      '<div class="inv-grow"></div>' +
      (inv.footerNote ? '<div class="inv-foot">' + esc(inv.footerNote) + '</div>' : '') + '</div>';
  }

  /** Imprime / guarda como PDF la factura sin abrir ventanas emergentes (iframe oculto). */
  function printInvoice(id) {
    const r = findInvoice(id);
    if (!r.ok) return;
    const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Factura ' + esc(r.value.number) + '</title>' +
      '<link href="' + FONT_LINK + '" rel="stylesheet">' +
      '<style>@page{size:A4;margin:0}html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}' + DOC_CSS + '</style></head><body>' + invoiceHtml(r.value) + '</body></html>';
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    const w = frame.contentWindow;
    w.document.open();
    w.document.write(html);
    w.document.close();
    const go = () => { try { w.focus(); w.print(); } finally { setTimeout(() => frame.remove(), 60000); } };
    const ready = w.document.fonts && w.document.fonts.ready ? Promise.race([w.document.fonts.ready, new Promise((x) => setTimeout(x, 2000))]) : Promise.resolve();
    ready.then(() => setTimeout(go, 150));
  }

  // ══ Interfaz ═══════════════════════════════════════════════════════════════════════════════════════
  let overlay = null;
  const ensureStyles = () => {
    if (document.getElementById('inv-doc-css')) return;
    const style = document.createElement('style');
    style.id = 'inv-doc-css';
    style.textContent = DOC_CSS;
    document.head.appendChild(style);
    if (!document.querySelector('link[href*="Montserrat"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = FONT_LINK;
      document.head.appendChild(link);
    }
  };

  const openOverlay = (inner, wide) => {
    ensureStyles();
    closeOverlay();
    overlay = document.createElement('div');
    overlay.id = 'inv-root';
    overlay.className = 'inv-overlay';
    overlay.innerHTML = '<div class="inv-dialog' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' + inner + '</div>';
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeOverlay(); });
    document.body.appendChild(overlay);
    return overlay;
  };
  function closeOverlay() { if (overlay) { overlay.remove(); overlay = null; } }
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && overlay) { closeOverlay(); e.stopPropagation(); } }, true);

  const statusPill = (s) => {
    const cls = { borrador: 'idle', emitida: 'violet', cobrada: 'ok', anulada: 'danger' }[s] || 'idle';
    return '<span class="pill ' + cls + '">' + (s === 'cobrada' ? '<svg class="oi" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>' : '<span class="dot"></span>') + STATUS_LABEL[s] + '</span>';
  };

  const ico = (d, s) => '<svg class="oi" width="' + (s || 16) + '" height="' + (s || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const ICO = {
    plus: '<path d="M5 12h14M12 5v14"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
    search: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    coins: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
    check: '<circle cx="12" cy="12" r="10"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    file: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    clip: '<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>'
  };

  const tabBtn = (id, label, count) => '<button class="tab ' + ((S.facTab || 'facturas') === id ? 'on' : '') + '" onclick="LigrowInvoicing.ui.tab(\'' + id + '\')">' + label + (count != null ? ' <span class="inv-count">' + count + '</span>' : '') + '</button>';

  function kpis() {
    const year = String(new Date().getFullYear());
    const live = INV.invoices.filter((i) => i.status !== 'anulada' && i.status !== 'borrador');
    const ofYear = live.filter((i) => String(i.date).startsWith(year));
    const billed = ofYear.reduce((n, i) => n + i.total, 0);
    const paid = ofYear.filter((i) => i.status === 'cobrada').reduce((n, i) => n + i.total, 0);
    const pend = live.filter((i) => i.status === 'emitida');
    const pendSum = pend.reduce((n, i) => n + i.total, 0);
    const overdue = pend.filter((i) => i.dueDate && i.dueDate < todayISO()).length;
    const vatYear = ofYear.reduce((n, i) => n + i.vatTotal, 0);
    return '<div class="pedidos-stats">' +
      '<div class="pk green"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.coins, 18) + 'Facturado ' + year + '</div><div class="pk-val">' + eur(billed).replace(',00', '') + '</div><div class="pk-sub">' + ofYear.length + (ofYear.length === 1 ? ' factura emitida' : ' facturas emitidas') + '</div></div></div>' +
      '<div class="pk green"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.check, 18) + 'Cobrado</div><div class="pk-val">' + eur(paid).replace(',00', '') + '</div><div class="pk-sub">' + ofYear.filter((i) => i.status === 'cobrada').length + ' cobradas</div></div></div>' +
      '<div class="pk amber"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.clock, 18) + 'Pendiente de cobro</div><div class="pk-val">' + eur(pendSum).replace(',00', '') + '</div><div class="pk-sub">' + pend.length + ' por cobrar' + (overdue ? ' · ' + overdue + ' vencidas' : '') + '</div></div></div>' +
      '<div class="pk neutral"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.file, 18) + 'IVA repercutido</div><div class="pk-val">' + eur(vatYear).replace(',00', '') + '</div><div class="pk-sub">En lo que va de ' + year + '</div></div></div></div>';
  }

  function listTab() {
    const q = norm(S.facSearch);
    const st = S.facStatus || '';
    const selClient = S.facClient || '';
    const rows = INV.invoices
      .filter((i) => (!st || i.status === st) && clientMatch(i, selClient) && (!q || norm([i.number, i.customer && i.customer.name, i.lines.map((l) => l.description).join(' ')].join(' ')).includes(q)))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));
    const body = rows.length
      ? '<div class="inv-table"><div class="inv-row inv-head-row"><div>Nº</div><div>Fecha</div><div>Cliente</div><div>Concepto</div><div class="r">Base</div><div class="r">IVA</div><div class="r">Total</div><div class="c">Estado</div><div class="r">Acciones</div></div>' +
        rows.map((i) => '<div class="inv-row" onclick="LigrowInvoicing.ui.view(\'' + i.id + '\')"><div class="inv-num-c">' + esc(i.number) + '</div><div>' + fmtDate(i.date) + '</div><div class="inv-cust">' + esc(i.customer.name) + '<small>' + esc(i.customer.taxId) + '</small>' + (i.projectId ? clientChip(i.projectId) : '') + '</div><div class="inv-desc">' + esc(i.lines.map((l) => l.description).join(' · ')) + '</div><div class="r">' + eur(i.subtotal) + '</div><div class="r">' + eur(i.vatTotal) + '</div><div class="r inv-total">' + eur(i.total) + '</div><div class="c">' + statusPill(i.status) + '</div><div class="r inv-acts" onclick="event.stopPropagation()"><button class="ord-btn" onclick="LigrowInvoicing.ui.view(\'' + i.id + '\')">' + ico(ICO.eye) + 'Ver</button><button class="ord-btn ord-kebab" title="Imprimir / guardar PDF" onclick="LigrowInvoicing.print(\'' + i.id + '\')">' + ico(ICO.print) + '</button></div></div>').join('') + '</div>'
      : '<div class="pedidos-empty"><div class="pedidos-empty-ico">' + ico(ICO.file, 30) + '</div><div class="pedidos-empty-title">' + (INV.invoices.length ? 'No hay facturas con esos filtros' : 'Todavía no hay facturas') + '</div><div class="pedidos-empty-desc">' + (INV.invoices.length ? 'Prueba con otra búsqueda o quita el filtro.' : 'Crea la primera o pídeselo al asistente: «crea una factura de hoy de 100 tarjetas, total 30 €».') + '</div><button class="pedidos-btn-primary" onclick="LigrowInvoicing.ui.edit()">' + ico(ICO.plus) + 'Nueva factura</button></div>';
    return kpis() +
      '<div class="pedidos-toolbar"><div class="ped-search">' + ico(ICO.search) + '<input id="inv-search-in" type="text" placeholder="Buscar por número, cliente o concepto…" value="' + esc(S.facSearch || '') + '" oninput="LigrowInvoicing.ui.search(this)" autocomplete="off"></div>' +
      selBox('Cliente', clientFilterOptions(INV.invoices, selClient), 'S.facClient=this.value;render()') + '<label class="ped-sel"><b>Estado:</b><select onchange="S.facStatus=this.value;render()"><option value="">Todos</option>' + STATUSES.map((s) => '<option value="' + s + '"' + (st === s ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>').join('') + '</select>' + ico(ICO.chev, 16).replace('class="oi"', 'class="oi chev"') + '</label></div>' + body;
  }


  const projectSelect = (value, name, extra) => '<select class="modal-in" data-f="' + name + '"' + (extra || '') + '><option value="">Sin asignar</option>' + clients().map((c) => '<option value="' + esc(c.id) + '"' + (c.id === value ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select>';
  const clientChip = (id) => {
    const c = clientById(id);
    return c ? '<span class="inv-cl" style="--c:' + esc(c.color || '#888') + '"><i>' + esc((c.initials || c.name || '?').slice(0, 3)) + '</i>' + esc(c.name) + '</span>' : '<span class="inv-cl none">Sin cliente asignado</span>';
  };
  /** Filtro «Cliente» con solo los clientes que tienen facturas (y «Sin asignar»). */
  function clientFilterOptions(list, selected) {
    const counts = {};
    list.forEach((i) => { const k = i.projectId && clientById(i.projectId) ? i.projectId : '__none'; counts[k] = (counts[k] || 0) + 1; });
    const opts = clients().map((c) => '<option value="' + esc(c.id) + '"' + (selected === c.id ? ' selected' : '') + '>' + esc(c.name) + ' (' + (counts[c.id] || 0) + ')</option>');
    if (counts.__none) opts.push('<option value="__none"' + (selected === '__none' ? ' selected' : '') + '>Sin asignar (' + counts.__none + ')</option>');
    return '<option value="">Todos</option>' + opts.join('');
  }
  const clientMatch = (i, sel) => !sel || (sel === '__none' ? !(i.projectId && clientById(i.projectId)) : i.projectId === sel);
  const selBox = (label, inner, onchange) => '<label class="ped-sel"><b>' + label + ':</b><select onchange="' + onchange + '">' + inner + '</select>' + ico(ICO.chev, 16).replace('class="oi"', 'class="oi chev"') + '</label>';

  // ── Archivo: facturas ordenadas por año y trimestre (con totales para la gestoría) ───────────────────────
  const QN = ['1.er trimestre', '2.º trimestre', '3.er trimestre', '4.º trimestre'];
  const QM = ['ene–mar', 'abr–jun', 'jul–sep', 'oct–dic'];
  const qOf = (iso) => Math.floor((Number(String(iso).slice(5, 7)) - 1) / 3) + 1;
  const yOf = (iso) => String(iso).slice(0, 4);
  const sumOf = (rows, k) => r2(rows.reduce((n, i) => n + (Number(i[k]) || 0), 0));
  const numCmp = (a, b) => String(b).localeCompare(String(a), undefined, { numeric: true });
  const ARC_STATUS = [['cobrada', 'Cobradas (abonadas)'], ['emitida', 'Pendientes de cobro'], ['todas', 'Todas'], ['anulada', 'Anuladas']];

  function arcStatusMatch(i, st) {
    if (st === 'todas') return i.status !== 'anulada' && i.status !== 'borrador';
    return i.status === st;
  }
  const filesOf = (id) => INV.files.filter((f) => f.invoiceId === id);

  /** Facturas del archivo según los filtros actuales, ya ordenadas. */
  function arcRows(opts) {
    const o = opts || {};
    const st = S.facArcStatus || 'cobrada';
    const q = norm(S.facArcSearch);
    const selClient = S.facArcClient || '';
    let rows = INV.invoices.filter((i) => arcStatusMatch(i, st) && clientMatch(i, selClient) && (!q || norm([i.number, i.customer && i.customer.name, i.customer && i.customer.taxId, i.lines.map((l) => l.description).join(' ')].join(' ')).includes(q)));
    const years = {};
    rows.forEach((i) => { const y = yOf(i.date); (years[y] = years[y] || { n: 0, q: {} }).n += 1; years[y].q[qOf(i.date)] = (years[y].q[qOf(i.date)] || 0) + 1; });
    const yearList = Object.keys(years).sort().reverse();
    let selYear = S.facArcYear && years[S.facArcYear] ? S.facArcYear : '';
    let selQ = selYear && S.facArcQuarter && years[selYear].q[S.facArcQuarter] ? Number(S.facArcQuarter) : 0;
    if (!o.ignorePeriod) {
      if (selYear) rows = rows.filter((i) => yOf(i.date) === selYear);
      if (selQ) rows = rows.filter((i) => qOf(i.date) === selQ);
    }
    rows = rows.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || numCmp(a.number, b.number));
    return { rows, years, yearList, selYear, selQ, st, selClient };
  }

  const money = (n) => eur(n).replace(',00', '');
  const totalsLine = (rows) => '<b>' + rows.length + '</b> ' + (rows.length === 1 ? 'factura' : 'facturas') + ' · Base <b>' + money(sumOf(rows, 'subtotal')) + '</b> · IVA <b>' + money(sumOf(rows, 'vatTotal')) + '</b>' + (sumOf(rows, 'irpf') ? ' · IRPF <b>−' + money(sumOf(rows, 'irpf')) + '</b>' : '') + ' · Total <b>' + money(sumOf(rows, 'total')) + '</b>';

  function arcRow(i) {
    const n = filesOf(i.id).length;
    const cobro = i.status === 'cobrada' ? (i.paidDate ? 'Cobrada ' + fmtDate(i.paidDate) : 'Cobrada') : null;
    return '<div class="inv-row" onclick="LigrowInvoicing.ui.view(\'' + i.id + '\')"><div class="inv-num-c">' + esc(i.number) + '</div><div>' + fmtDate(i.date) + '</div><div class="inv-cust">' + esc(i.customer.name) + '<small>' + esc(i.customer.taxId) + '</small>' + (i.projectId ? clientChip(i.projectId) : '') + '</div>' +
      '<div class="inv-desc">' + esc(i.lines.map((l) => l.description).join(' · ')) + (n ? ' <span class="inv-clip" title="' + n + ' archivo(s) adjunto(s)">' + ico(ICO.clip, 13) + n + '</span>' : '') + '</div>' +
      '<div class="r">' + eur(i.subtotal) + '</div><div class="r">' + eur(i.vatTotal) + '</div><div class="r inv-total">' + eur(i.total) + '</div>' +
      '<div class="c">' + (cobro ? '<span class="inv-paid-d">' + ico(ICO.check, 14) + esc(cobro.replace('Cobrada', '').trim() || 'Cobrada') + '</span>' : statusPill(i.status)) + '</div>' +
      '<div class="r inv-acts" onclick="event.stopPropagation()"><button class="ord-btn" onclick="LigrowInvoicing.ui.view(\'' + i.id + '\')">' + ico(ICO.eye) + 'Ver</button><button class="ord-btn ord-kebab" title="Imprimir / guardar PDF" onclick="LigrowInvoicing.print(\'' + i.id + '\')">' + ico(ICO.print) + '</button></div></div>';
  }

  function archiveTab() {
    const a = arcRows();
    const { rows, years, yearList, selYear, selQ, st } = a;
    const sel = (label, inner, onchange, extra) => '<label class="ped-sel' + (extra && extra.disabled ? ' disabled' : '') + '"' + (extra && extra.title ? ' title="' + esc(extra.title) + '"' : '') + '><b>' + label + ':</b><select onchange="' + onchange + '"' + (extra && extra.disabled ? ' disabled' : '') + '>' + inner + '</select>' + ico(ICO.chev, 16).replace('class="oi"', 'class="oi chev"') + '</label>';
    const yearOpts = '<option value="">Todos</option>' + yearList.map((y) => '<option value="' + y + '"' + (y === selYear ? ' selected' : '') + '>' + y + ' (' + years[y].n + ')</option>').join('');
    const qOpts = selYear ? '<option value="">Todo el año</option>' + [1, 2, 3, 4].filter((n) => years[selYear].q[n]).map((n) => '<option value="' + n + '"' + (n === selQ ? ' selected' : '') + '>' + QN[n - 1] + ' · ' + QM[n - 1] + ' (' + years[selYear].q[n] + ')</option>').join('') : '<option value="">Elige un año</option>';
    const stOpts = ARC_STATUS.map(([v, l]) => '<option value="' + v + '"' + (v === st ? ' selected' : '') + '>' + l + '</option>').join('');
    const period = selYear ? (selQ ? QN[selQ - 1] + ' ' + selYear : 'Año ' + selYear) : 'Todos los años';

    const cards = '<div class="pedidos-stats">' +
      '<div class="pk ' + (st === 'emitida' ? 'amber' : 'green') + '"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.coins, 18) + (st === 'cobrada' ? 'Total cobrado' : st === 'emitida' ? 'Pendiente de cobro' : 'Total facturado') + '</div><div class="pk-val">' + money(sumOf(rows, 'total')) + '</div><div class="pk-sub">' + rows.length + (rows.length === 1 ? ' factura' : ' facturas') + ' · ' + period + '</div></div></div>' +
      '<div class="pk neutral"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.file, 18) + 'Base imponible</div><div class="pk-val">' + money(sumOf(rows, 'subtotal')) + '</div><div class="pk-sub">Sin IVA</div></div></div>' +
      '<div class="pk neutral"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.file, 18) + 'IVA repercutido</div><div class="pk-val">' + money(sumOf(rows, 'vatTotal')) + '</div><div class="pk-sub">Para el modelo 303</div></div></div>' +
      '<div class="pk amber"><div class="pk-body"><div class="pk-lbl">' + ico(ICO.file, 18) + 'IRPF retenido</div><div class="pk-val">' + money(sumOf(rows, 'irpf')) + '</div><div class="pk-sub">Retenciones en tus facturas</div></div></div></div>';

    const toolbar = '<div class="pedidos-toolbar"><div class="ped-search">' + ico(ICO.search) + '<input id="inv-arc-search" type="text" placeholder="Buscar por número, cliente, NIF o concepto…" value="' + esc(S.facArcSearch || '') + '" oninput="LigrowInvoicing.ui.arcSearch(this)" autocomplete="off"></div>' +
      sel('Estado', stOpts, 'LigrowInvoicing.ui.arcStatus(this.value)') +
      sel('Cliente', clientFilterOptions(INV.invoices.filter((i) => arcStatusMatch(i, st)), a.selClient), 'S.facArcClient=this.value;S.facArcYear=\'\';S.facArcQuarter=\'\';render()') +
      sel('Año', yearOpts, 'LigrowInvoicing.ui.arcYear(this.value)') +
      sel('Trimestre', qOpts, 'LigrowInvoicing.ui.arcQuarter(this.value)', selYear ? null : { disabled: true, title: 'Elige primero un año' }) +
      '<button class="pedidos-btn-primary" style="height:42px" onclick="LigrowInvoicing.ui.csv()" title="Descargar estas facturas en CSV (para Excel o tu gestoría)"' + (rows.length ? '' : ' disabled') + '>' + ico(ICO.download) + 'Descargar CSV</button></div>';

    let body;
    if (!rows.length) {
      body = '<div class="pedidos-empty"><div class="pedidos-empty-ico">' + ico(ICO.archive, 30) + '</div><div class="pedidos-empty-title">' + (st === 'cobrada' && !INV.invoices.some((i) => i.status === 'cobrada') ? 'Aún no hay facturas cobradas' : 'No hay facturas con esos filtros') + '</div><div class="pedidos-empty-desc">' + (st === 'cobrada' ? 'Cuando marques una factura como cobrada (o se lo pidas al asistente) se archivará aquí, ordenada por año y trimestre.' : 'Prueba con otro estado, año o búsqueda.') + '</div></div>';
    } else {
      const head = '<div class="inv-row inv-head-row"><div>Nº</div><div>Fecha</div><div>Cliente</div><div>Concepto</div><div class="r">Base</div><div class="r">IVA</div><div class="r">Total</div><div class="c">Cobro</div><div class="r">Acciones</div></div>';
      let html = '';
      let lastYear = '';
      // Se agrupa en orden: año (si se ven varios) → trimestre
      const groups = [];
      rows.forEach((i) => {
        const key = yOf(i.date) + '-' + qOf(i.date);
        if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, y: yOf(i.date), q: qOf(i.date), rows: [] });
        groups[groups.length - 1].rows.push(i);
      });
      groups.forEach((g) => {
        if (!selYear && g.y !== lastYear) {
          const yr = rows.filter((i) => yOf(i.date) === g.y);
          html += '<div class="inv-grp inv-grp-y"><div class="inv-grp-t">' + g.y + '</div><div class="inv-grp-s">' + totalsLine(yr) + '</div></div>';
          lastYear = g.y;
        }
        html += '<div class="inv-grp"><div class="inv-grp-t">' + QN[g.q - 1] + ' ' + g.y + ' <small>' + QM[g.q - 1] + '</small></div><div class="inv-grp-s">' + totalsLine(g.rows) + '</div></div>' + g.rows.map(arcRow).join('');
      });
      body = '<div class="inv-table inv-arc">' + head + html + '</div>';
    }
    return cards + toolbar + body;
  }

  function csvDownload() {
    const { rows } = arcRows();
    if (!rows.length) return;
    const cell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const n = (v) => String(r2(v).toFixed(2)).replace('.', ',');
    const head = ['Número', 'Fecha', 'Trimestre', 'Cliente', 'NIF cliente', 'Concepto', 'Base imponible', 'IVA', 'IRPF', 'Total', 'Estado', 'Fecha de cobro'];
    const lines = rows.map((i) => [i.number, fmtDate(i.date), yOf(i.date) + ' T' + qOf(i.date), i.customer.name, i.customer.taxId, i.lines.map((l) => l.description).join(' · '), n(i.subtotal), n(i.vatTotal), n(i.irpf), n(i.total), STATUS_LABEL[i.status], fmtDate(i.paidDate)].map(cell).join(';'));
    lines.push(['TOTAL', '', '', '', '', '', n(sumOf(rows, 'subtotal')), n(sumOf(rows, 'vatTotal')), n(sumOf(rows, 'irpf')), n(sumOf(rows, 'total')), '', ''].map(cell).join(';'));
    const blob = new Blob(['﻿' + [head.map(cell).join(';')].concat(lines).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const { selYear, selQ, st } = arcRows();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'facturas-' + (st === 'todas' ? 'todas' : st === 'cobrada' ? 'cobradas' : st === 'emitida' ? 'pendientes' : 'anuladas') + (selYear ? '-' + selYear + (selQ ? '-T' + selQ : '') : '') + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ── Por cliente: lo que se factura y lo que se compra para cada cliente de Ligrow ───────────────────────
  const ordersOf = () => { const pv = typeof DATA !== 'undefined' ? DATA.find((p) => p.type === 'proveedor') : null; return (pv && pv.orders) || []; };

  function byClientTab() {
    const live = INV.invoices.filter((i) => i.status === 'emitida' || i.status === 'cobrada');
    const orders = ordersOf();
    const known = new Set(clients().map((c) => c.id));
    const card = (c) => {
      const inv = live.filter((i) => (c ? i.projectId === c.id : !known.has(i.projectId)));
      const ord = orders.filter((o) => (c ? o.clientId === c.id : !known.has(o.clientId)));
      const billed = sumOf(inv, 'total');
      const base = sumOf(inv, 'subtotal');
      const paid = sumOf(inv.filter((i) => i.status === 'cobrada'), 'total');
      const pend = r2(billed - paid);
      const spent = r2(ord.reduce((n, o) => n + (Number(o.totalAmount) || 0), 0));
      const none = !inv.length && !ord.length;
      const id = c ? c.id : '__none';
      return '<div class="inv-cc' + (none ? ' empty' : '') + '"><div class="inv-cc-h">' + (c ? clientChip(c.id) : '<span class="inv-cl none">Sin cliente asignado</span>') + '</div>' +
        (none ? '<div class="inv-cc-e">' + (c ? 'Todavía sin facturas ni compras.' : 'Todo está asignado. 🎉') + '</div>' :
          '<div class="inv-cc-g"><div><small>Facturado</small><b>' + money(billed) + '</b><em>' + inv.length + (inv.length === 1 ? ' factura' : ' facturas') + '</em></div><div><small>Cobrado</small><b class="g">' + money(paid) + '</b></div><div><small>Pendiente</small><b' + (pend > 0 ? ' class="a"' : '') + '>' + money(pend) + '</b></div><div><small>Compras de material</small><b>' + money(spent) + '</b><em>' + ord.length + (ord.length === 1 ? ' pedido' : ' pedidos') + '</em></div></div>' +
          (inv.length && ord.length ? '<div class="inv-cc-m">Margen aprox.: <b>' + money(r2(base - spent)) + '</b> <small>(base facturada − compras)</small></div>' : '')) +
        '<div class="inv-cc-a">' + (inv.length ? '<button class="ord-btn" onclick="LigrowInvoicing.ui.goInvoices(\'' + id + '\')">' + ico(ICO.file) + 'Facturas</button>' : '') + (ord.length ? '<button class="ord-btn" onclick="LigrowInvoicing.ui.goOrders(\'' + id + '\')">' + ico(ICO.coins) + 'Compras</button>' : '') + '</div></div>';
    };
    const withData = clients().map((c) => ({ c, v: sumOf(live.filter((i) => i.projectId === c.id), 'total') + 1e-6 * orders.filter((o) => o.clientId === c.id).length })).sort((a, b) => b.v - a.v).map((x) => x.c);
    // Clientes de facturación con facturas sin cliente de Ligrow: se asignan de una vez
    const loose = INV.customers.filter((c) => INV.invoices.some((i) => i.customerId === c.id && !(i.projectId && known.has(i.projectId))));
    const looseOrders = orders.filter((o) => !(o.clientId && known.has(o.clientId))).length;
    const assign = loose.length ? '<div class="card inv-assign"><div class="card-head">Facturas sin cliente asignado</div><p>Elige a qué cliente de Ligrow pertenece cada cliente de facturación y se asignarán todas sus facturas a la vez.</p>' +
      loose.map((c) => '<div class="inv-assign-r"><div class="inv-cust">' + esc(c.name) + '<small>' + INV.invoices.filter((i) => i.customerId === c.id && !(i.projectId && known.has(i.projectId))).length + ' facturas sin asignar</small></div><select class="modal-in" onchange="LigrowInvoicing.ui.assignCustomer(\'' + c.id + '\',this.value)"><option value="">Asignar a…</option>' + clients().map((k) => '<option value="' + esc(k.id) + '">' + esc(k.name) + '</option>').join('') + '</select></div>').join('') + '</div>' : '';
    return '<p class="inv-bc-note">Cada factura y cada compra de material se puede asignar a un cliente de Ligrow. Aquí ves de un vistazo lo que facturas y lo que compras para cada uno.' + (looseOrders ? ' <b>' + looseOrders + ' pedido(s)</b> a proveedores sin cliente.' : '') + '</p>' + assign +
      '<div class="inv-cc-grid">' + withData.map(card).join('') + card(null) + '</div>';
  }

  function customersTab() {
    const rows = INV.customers.map((c) => '<div class="inv-row cus" onclick="LigrowInvoicing.ui.customer(\'' + c.id + '\')"><div class="inv-cust">' + esc(c.name) + '<small>' + esc(c.taxId) + '</small></div><div>' + esc([c.address, c.postalCode, c.city].filter(Boolean).join(', ')) + (c.projectId ? '<br>' + clientChip(c.projectId) : '') + '</div><div>' + esc(c.email || '') + '</div><div>' + INV.invoices.filter((i) => i.customerId === c.id).length + ' facturas</div><div class="r" onclick="event.stopPropagation()"><button class="ord-btn" onclick="LigrowInvoicing.ui.customer(\'' + c.id + '\')">' + ico(ICO.edit) + 'Editar</button></div></div>').join('');
    return '<div class="pedidos-toolbar"><div style="flex:1;font-size:13px;color:var(--text-2)">Personas y empresas a las que facturas. Sus datos fiscales salen en cada factura.</div><button class="pedidos-btn-primary" onclick="LigrowInvoicing.ui.customer()">' + ico(ICO.plus) + 'Nuevo cliente</button></div>' +
      (INV.customers.length ? '<div class="inv-table"><div class="inv-row cus inv-head-row"><div>Cliente</div><div>Dirección</div><div>Email</div><div>Facturas</div><div class="r">Acciones</div></div>' + rows + '</div>' : '<div class="pedidos-empty"><div class="pedidos-empty-title">Aún no hay clientes de facturación</div><div class="pedidos-empty-desc">Se crean al facturar (el asistente te pedirá los datos) o con el botón «Nuevo cliente».</div></div>');
  }

  const field = (label, name, value, attrs) => '<div class="modal-field"><div class="modal-lbl">' + label + '</div><input class="modal-in" data-f="' + name + '" value="' + esc(value == null ? '' : value) + '" ' + (attrs || '') + '></div>';

  function settingsTab() {
    const s = INV.settings;
    const miss = ops.missingIssuer();
    return (miss.length ? '<div class="ai-warn" style="display:block;margin:0 0 14px">Faltan datos del emisor para poder facturar: <b>' + miss.join(', ') + '</b>.</div>' : '') +
      '<div class="card inv-settings" id="inv-settings-form"><div class="card-head">Datos del emisor (aparecen en «Dades de facturació»)</div><div class="inv-grid">' +
      field('Nombre o razón social *', 'companyName', s.companyName) + field('NIF/CIF/DNI *', 'taxId', s.taxId) + field('Se imprime como', 'taxIdLabel', s.taxIdLabel, 'placeholder="NIF, DNI, CIF…"') + field('Dirección *', 'address', s.address) + field('Código postal *', 'postalCode', s.postalCode) + field('Población *', 'city', s.city) + field('País', 'country', s.country) + field('Email', 'email', s.email) + field('Teléfono', 'phone', s.phone) + field('Web', 'website', s.website) + '</div>' +
      '<div class="card-head" style="margin-top:18px">Cobro y numeración</div><div class="inv-grid">' +
      field('Banco', 'bankName', s.bankName) + field('IBAN para cobros', 'iban', s.iban) +
      field('Serie (vacía = 104, 105, 106…)', 'series', s.series, 'placeholder="vacía"') +
      field('Numerar desde (mínimo)', 'startNumber', s.startNumber, 'type="number" min="1"') +
      field('IVA por defecto (%)', 'defaultVatRate', s.defaultVatRate, 'type="number" step="0.01"') + field('IRPF por defecto (%)', 'defaultIrpfRate', s.defaultIrpfRate, 'type="number" step="0.01"') +
      field('Días de pago', 'paymentDays', s.paymentDays, 'type="number" min="0"') + field('Forma de pago', 'paymentMethod', s.paymentMethod) +
      '<div class="modal-field"><div class="modal-lbl">Idioma de la factura</div><select class="modal-in" data-f="invoiceLanguage"><option value="ca"' + (s.invoiceLanguage === 'ca' ? ' selected' : '') + '>Català</option><option value="es"' + (s.invoiceLanguage === 'es' ? ' selected' : '') + '>Castellano</option></select></div></div>' +
      '<div class="modal-field" style="margin-top:6px"><div class="modal-lbl">Texto al pie de las facturas (opcional)</div><input class="modal-in" data-f="footerNote" value="' + esc(s.footerNote) + '"></div>' +
      '<p style="font-size:12px;color:var(--text-3);margin:10px 0 0">Con la serie vacía, cada factura nueva usa el número siguiente al mayor que exista, sin bajar nunca del que indiques en «Numerar desde» (por ejemplo, 106).</p>' +
      '<div style="margin-top:14px"><button class="pedidos-btn-primary" onclick="LigrowInvoicing.ui.saveSettings()">Guardar ajustes</button></div></div>';
  }

  /** Aviso de estado del guardado (Supabase). */
  function storageBanner() {
    const notReady = INV.errorCode === 'storage_not_ready' || /faltan tablas|tablas de facturaci/i.test(INV.error || '');
    if (INV.error) return '<div class="inv-banner err"><b>No se ha guardado en Supabase.</b> ' + esc(INV.error) + ' <button class="inv-link" onclick="LigrowInvoicing.ui.diagnose()">' + (notReady ? 'Ver qué falta y cómo arreglarlo' : 'Diagnosticar') + '</button></div>';
    if (INV.storage === 'memory') return '<div class="inv-banner warn"><b>Guardado temporal.</b> El servidor no tiene Supabase configurado: lo que hagas aquí se pierde al reiniciarlo.</div>';
    if (INV.loaded && INV.storage === 'supabase' && INV.filesReady === false) return '<div class="inv-banner warn"><b>Falta la tabla de archivos adjuntos.</b> Las facturas se guardan bien, pero para adjuntar PDF hay que ejecutar un SQL. <button class="inv-link" onclick="LigrowInvoicing.ui.diagnose()">Ver cómo</button></div>';
    return '';
  }

  const syncBadge = () => {
    if (!INV.loaded) return '<span class="inv-sync">Comprobando…</span>';
    if (INV.error) return '<span class="inv-sync bad"><i></i>Sin sincronizar</span>';
    if (INV.storage === 'memory') return '<span class="inv-sync warn"><i></i>Temporal</span>';
    return '<span class="inv-sync ok"><i></i>Guardado en Supabase</span>';
  };

  /** Pantalla de diagnóstico: qué tablas existen y el SQL para crear las que faltan. */
  async function diagnose() {
    openOverlay('<div class="inv-bar"><div><div class="inv-bar-t">Estado de Supabase</div><div class="inv-bar-s">Comprobando las tablas de facturación…</div></div><div class="inv-bar-a"><button class="inv-x" onclick="LigrowInvoicing.ui.close()" aria-label="Cerrar">×</button></div></div><div class="inv-scroll inv-form" id="inv-diag"><p>Un momento…</p></div>');
    const [d, sql] = await Promise.all([call('GET', '/diagnose'), fetch(API + '/schema.sql', { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : '')).catch(() => '')]);
    const box = document.getElementById('inv-diag');
    if (!box) return;
    if (!d.ok) { box.innerHTML = '<div class="inv-banner err">' + esc(d.message) + '</div>'; return; }
    const t = d.data.tables || {};
    const names = { invoice_settings: 'Ajustes del emisor', invoice_customers: 'Clientes de facturación', invoices: 'Facturas', invoice_files: 'Archivos adjuntos', 'invoices.project_id': 'Cliente de Ligrow en facturas', 'invoice_customers.project_id': 'Cliente de Ligrow en clientes de facturación', 'supplier_orders.client_id': 'Cliente en pedidos a proveedores' };
    const rows = Object.keys(t).map((k) => '<div class="inv-diag-r ' + (t[k].ok ? 'ok' : 'bad') + '"><span>' + (t[k].ok ? '✓' : '✗') + '</span><div><b>' + esc(names[k] || k) + '</b> <code>' + k + '</code><small>' + (t[k].ok ? t[k].rows + ' registro(s)' : esc(t[k].error)) + '</small></div></div>').join('');
    box.innerHTML = '<div class="inv-diag">' + rows + '</div>' +
      (d.data.ok ? '<p class="inv-diag-ok">Todas las tablas responden correctamente. Si algo no se guarda, ciérralo y vuelve a intentarlo; si sigue fallando, copia el mensaje rojo y envíamelo.</p>'
        : '<p><b>Cómo arreglarlo (1 minuto):</b></p><ol class="inv-diag-steps"><li>Abre <b>Supabase → SQL Editor → New query</b>.</li><li>Pulsa «Copiar SQL», pégalo y dale a <b>Run</b>. Es seguro repetirlo: solo crea lo que falta y no toca tus datos.</li><li>Vuelve aquí y pulsa «Comprobar de nuevo».</li></ol>' +
          '<div class="inv-actions" style="justify-content:flex-start;margin:6px 0 10px"><button class="modal-ok" onclick="LigrowInvoicing.ui.copySql()">Copiar SQL</button><button class="modal-cancel" onclick="LigrowInvoicing.ui.diagnose()">Comprobar de nuevo</button></div>' +
          '<textarea class="modal-in inv-sql" id="inv-sql" readonly rows="8">' + esc(sql || ('El SQL está en ' + d.data.migration + ' del repositorio.')) + '</textarea>');
    if (d.data.ok) { INV.error = ''; INV.errorCode = ''; load(true); }
  }

  function nav() {
    if (!INV.loaded && isAdmin()) load();
    if (!isAdmin()) return '<div class="mn"><div class="ct"><p style="color:var(--text-3)">No tienes acceso a la facturación.</p></div></div>';
    const tab = S.facTab || 'facturas';
    return '<div class="mn"><div class="tb"><div class="tb-row1"><div style="flex:1"><div class="proj-title-row"><h1 class="proj-title">Facturas</h1><span class="type-pill">Facturación</span></div><div class="proj-sub-text">Emite, archiva y descarga tus facturas · ' + syncBadge() + '</div></div>' +
      '<div class="tb-actions-group"><button type="button" class="tb-btn-sec" onclick="LigrowInvoicing.ui.uploadForAI()" title="Sube y revisa una factura emitida o recibida">' + ico(ICO.upload) + 'Subir factura</button><button type="button" class="tb-btn-pri" onclick="LigrowInvoicing.ui.edit()">' + ico(ICO.plus) + 'Nueva factura</button></div></div>' +
      '<div class="tb-tabs-bar"><div class="tabs">' + tabBtn('facturas', 'Emitidas', INV.invoices.length) + tabBtn('recibidas', 'Recibidas', ordersOf().filter(o => o.invoiceNumber).length) + tabBtn('archivo', 'Archivo', INV.invoices.filter((i) => i.status === 'cobrada').length) + tabBtn('porcliente', 'Por cliente') + tabBtn('clientes', 'Datos de clientes', INV.customers.length) + tabBtn('ajustes', 'Ajustes') + '</div></div></div>' +
      '<div class="ct"><div class="pedidos-layout">' + storageBanner() + (tab === 'recibidas' ? receivedTab() : tab === 'clientes' ? customersTab() : tab === 'ajustes' ? settingsTab() : tab === 'archivo' ? archiveTab() : tab === 'porcliente' ? byClientTab() : listTab()) + '</div></div></div>';
  }

  // ── Vista previa ──────────────────────────────────────────────────────────────────────────────────
  function viewModal(id) {
    const r = findInvoice(id);
    if (!r.ok) return;
    const i = r.value;
    openOverlay(
      '<div class="inv-bar"><div><div class="inv-bar-t">' + esc(i.number) + ' ' + statusPill(i.status) + '</div><div class="inv-bar-s">' + esc(i.customer.name) + ' · ' + eur(i.total) + '</div></div><div class="inv-bar-a">' +
      '<button class="tb-btn-pri" onclick="LigrowInvoicing.print(\'' + i.id + '\')">' + ico(ICO.print) + 'PDF / Imprimir</button>' +
      '<button class="tb-btn-sec" onclick="LigrowInvoicing.ui.edit(\'' + i.id + '\')">' + ico(ICO.edit) + 'Editar</button>' +
      (i.status === 'cobrada' ? '' : i.status === 'anulada' ? '' : '<button class="tb-btn-sec" onclick="LigrowInvoicing.ui.setStatus(\'' + i.id + '\',\'cobrada\')">' + ico(ICO.check) + 'Marcar cobrada</button>') +
      (i.status === 'anulada' ? '<button class="tb-btn-sec" onclick="LigrowInvoicing.ui.setStatus(\'' + i.id + '\',\'emitida\')">Reactivar</button>' : '<button class="tb-btn-sec" onclick="LigrowInvoicing.ui.setStatus(\'' + i.id + '\',\'anulada\')">Anular</button>') +
      '<button class="tb-btn-sec danger" onclick="LigrowInvoicing.ui.del(\'' + i.id + '\')" title="Eliminar">' + ico(ICO.trash) + '</button>' +
      '<button class="inv-x" onclick="LigrowInvoicing.ui.close()" aria-label="Cerrar">×</button></div></div>' +
      filesBar(i) + '<div class="inv-scroll">' + invoiceHtml(i) + '</div>', true);
  }

  // ── Archivos adjuntos de una factura (PDF original, justificante de cobro…) ──────────────────────────────
  const KIND_LABEL = { factura: 'Factura', justificante: 'Justificante', otro: 'Archivo' };
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function filesBar(i) {
    const list = filesOf(i.id);
    const chips = list.map((f) => '<span class="inv-chip"><a href="' + API + '/files/' + encodeURIComponent(f.id) + '" target="_blank" rel="noopener" title="Abrir">' + ico(ICO.clip, 13) + '<b>' + esc(KIND_LABEL[f.kind] || 'Archivo') + '</b> ' + esc(f.name) + ' <small>' + kb(f.size) + '</small></a><button onclick="LigrowInvoicing.ui.delFile(\'' + f.id + '\',\'' + i.id + '\')" title="Quitar archivo" aria-label="Quitar archivo">×</button></span>').join('');
    const disabled = INV.filesReady === false;
    return '<div class="inv-files"><span class="inv-files-t">Archivos</span>' + (chips || '<span class="inv-files-e">' + (disabled ? 'Falta crear la tabla de archivos en Supabase.' : 'Sin archivos adjuntos') + '</span>') +
      (disabled ? '<button class="inv-link" onclick="LigrowInvoicing.ui.diagnose()">Ver cómo activarlo</button>' : '<button class="inv-link" onclick="LigrowInvoicing.ui.attach(\'' + i.id + '\',\'factura\')">+ PDF de la factura</button><button class="inv-link" onclick="LigrowInvoicing.ui.attach(\'' + i.id + '\',\'justificante\')">+ Justificante de cobro</button>') + '</div>';
  }

  const readDataUrl = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('No se ha podido leer el archivo.')); r.readAsDataURL(file); });

  /** Sube un archivo a una factura (esperando antes a que la factura esté guardada). Devuelve los datos del archivo. */
  async function uploadFileData(invoiceId, file) {
    const inv = INV.invoices.find((x) => x.id === invoiceId);
    await saveChain.catch(() => false);
    if (inv && synced.invoices.get(inv.id) !== sig(inv)) await flush();
    const fid = uid('fil_');
    const r = await call('PUT', '/invoices/' + encodeURIComponent(invoiceId) + '/files/' + encodeURIComponent(fid), { name: file.name, kind: file.kind || 'otro', data: file.data });
    if (!r.ok) throw new Error(r.message);
    INV.files.push(r.data.file);
    return r.data.file;
  }

  const checkUpload = (file) => {
    if (file.size > 3 * 1024 * 1024) throw new Error('El archivo pesa más de 3 MB. Comprímelo y vuelve a intentarlo.');
    if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(file.type)) throw new Error('Solo se admiten PDF o imágenes (JPG, PNG, WebP).');
  };

  async function attachFile(invoiceId, kind) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,image/jpeg,image/png,image/webp';
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        checkUpload(file);
        const data = await readDataUrl(file);
        await uploadFileData(invoiceId, { name: file.name, kind, data });
        viewModal(invoiceId);
        render();
      } catch (e) { alert('No se ha podido adjuntar: ' + e.message); }
    };
    input.click();
  }

  async function removeFile(fid, invoiceId) {
    if (!confirm('¿Quitar este archivo de la factura?')) return;
    const r = await call('DELETE', '/files/' + encodeURIComponent(fid));
    if (!r.ok) return alert('No se ha podido quitar: ' + r.message);
    INV.files = INV.files.filter((f) => f.id !== fid);
    viewModal(invoiceId);
    render();
  }

  // ── Editor ────────────────────────────────────────────────────────────────────────────────────────
  let draft = null;

  const lineRow = (l, idx) => '<div class="inv-line" data-i="' + idx + '"><input class="modal-in" data-l="description" placeholder="Descripción" value="' + esc(l.description) + '"><input class="modal-in" data-l="quantity" type="number" step="0.01" min="0" value="' + esc(l.quantity) + '"><input class="modal-in" data-l="unitPrice" type="number" step="0.0001" min="0" value="' + esc(l.unitPrice) + '"><input class="modal-in" data-l="vatRate" type="number" step="0.01" min="0" value="' + esc(l.vatRate) + '"><div class="inv-line-t" data-t>' + eur(l.net) + '</div><button class="inv-line-x" onclick="LigrowInvoicing.ui.rmLine(' + idx + ')" aria-label="Quitar línea">×</button></div>';

  function editorHtml() {
    const d = draft;
    const t = computeTotals(d.lines, d.irpfRate);
    return '<div class="inv-bar"><div><div class="inv-bar-t">' + (d.id ? 'Editar ' + esc(d.number) : 'Nueva factura') + '</div><div class="inv-bar-s">Los importes se calculan solos</div></div><div class="inv-bar-a"><button class="inv-x" onclick="LigrowInvoicing.ui.close()" aria-label="Cerrar">×</button></div></div>' +
      '<div class="inv-scroll inv-form" id="inv-form">' +
      '<div class="inv-grid"><div class="modal-field"><div class="modal-lbl">Cliente *</div><select class="modal-in" data-f="customerId" onchange="LigrowInvoicing.ui.pickCustomer(this.value)"><option value="">Selecciona…</option>' + INV.customers.map((c) => '<option value="' + c.id + '"' + (d.customerId === c.id ? ' selected' : '') + '>' + esc(c.name) + ' (' + esc(c.taxId) + ')</option>').join('') + '</select><button class="inv-link" onclick="LigrowInvoicing.ui.newCustomerFromEditor()">+ Nuevo cliente</button></div>' +
      '<div class="modal-field"><div class="modal-lbl">Cliente de Ligrow</div>' + projectSelect(d.projectId || '', 'projectId') + '</div>' +
      field('Fecha *', 'date', d.date, 'type="date"') + field('Vencimiento', 'dueDate', d.dueDate, 'type="date"') + field('Forma de pago', 'paymentMethod', d.paymentMethod) + field('IVA general (%)', 'vatRate', d.vatRate, 'type="number" step="0.01"') + field('IRPF (%)', 'irpfRate', d.irpfRate, 'type="number" step="0.01"') + field('Referencia del cliente', 'reference', d.reference) +
      '<div class="modal-field"><div class="modal-lbl">Estado</div><select class="modal-in" data-f="status">' + STATUSES.map((s) => '<option value="' + s + '"' + (d.status === s ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>').join('') + '</select></div></div>' +
      '<div class="modal-lbl" style="margin-top:14px">Líneas (precio unitario SIN IVA)</div><div class="inv-line inv-line-h"><span>Descripción</span><span>Cant.</span><span>Precio</span><span>IVA %</span><span>Importe</span><span></span></div><div id="inv-lines">' + d.lines.map(lineRow).join('') + '</div>' +
      '<button class="inv-link" onclick="LigrowInvoicing.ui.addLine()">+ Añadir línea</button>' +
      '<div class="modal-field" style="margin-top:12px"><div class="modal-lbl">Adjuntar PDF de la factura (opcional · PDF o imagen, máx. 3 MB)</div><input class="modal-in" type="file" id="inv-ed-file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple></div>' +
      '<div class="modal-field" style="margin-top:12px"><div class="modal-lbl">Observaciones</div><textarea class="modal-in" data-f="notes" rows="2">' + esc(d.notes) + '</textarea></div>' +
      '<div class="inv-sum" id="inv-sum">' + sumHtml(t) + '</div>' +
      '<div class="inv-actions"><button class="modal-cancel" onclick="LigrowInvoicing.ui.close()">Cancelar</button><button class="modal-ok" onclick="LigrowInvoicing.ui.saveInvoice()">' + (d.id ? 'Guardar cambios' : 'Crear factura') + '</button></div></div>';
  }

  const sumHtml = (t) => '<div>Base imponible <b>' + eur(t.subtotal) + '</b></div>' + t.vatBreakdown.map((b) => '<div>IVA ' + num(b.rate) + ' % <b>' + eur(b.vat) + '</b></div>').join('') + (t.irpf ? '<div>IRPF <b>−' + eur(t.irpf) + '</b></div>' : '') + '<div class="grand">Total <b>' + eur(t.total) + '</b></div>';

  function readEditor() {
    const form = document.getElementById('inv-form');
    if (!form || !draft) return;
    form.querySelectorAll('[data-f]').forEach((el) => { draft[el.getAttribute('data-f')] = el.value; });
    form.querySelectorAll('.inv-line[data-i]').forEach((row) => {
      const i = Number(row.getAttribute('data-i'));
      row.querySelectorAll('[data-l]').forEach((el) => { draft.lines[i][el.getAttribute('data-l')] = el.value; });
      const l = draft.lines[i];
      const parsed = { description: l.description, quantity: parseFloat(l.quantity) || 0, unitPrice: parseFloat(l.unitPrice) || 0, vatRate: parseFloat(l.vatRate) || 0 };
      draft.lines[i] = Object.assign(parsed, recomputeLine(parsed));
      const t = row.querySelector('[data-t]');
      if (t) t.textContent = eur(draft.lines[i].net);
    });
    const sum = document.getElementById('inv-sum');
    if (sum) sum.innerHTML = sumHtml(computeTotals(draft.lines, parseFloat(draft.irpfRate) || 0));
  }

  function openEditor(id) {
    ensureStyles();
    if (id) {
      const r = findInvoice(id);
      if (!r.ok) return;
      draft = clone(r.value);
      draft.lines = draft.lines.map((l) => Object.assign({}, l));
    } else {
      const s = INV.settings;
      const date = todayISO();
      draft = { id: '', number: '', status: 'emitida', date, dueDate: addDays(date, s.paymentDays), customerId: INV.customers.length === 1 ? INV.customers[0].id : '', projectId: INV.customers.length === 1 ? INV.customers[0].projectId || '' : '', paymentMethod: s.paymentMethod, vatRate: s.defaultVatRate, irpfRate: s.defaultIrpfRate || 0, reference: '', notes: '', lines: [Object.assign({ description: '', quantity: 1, unitPrice: 0, vatRate: s.defaultVatRate }, { net: 0, vat: 0, total: 0 })] };
    }
    const o = openOverlay(editorHtml(), true);
    o.addEventListener('input', readEditor);
  }

  function saveInvoiceFromEditor() {
    readEditor();
    const d = draft;
    if (!d.customerId) return alert('Selecciona el cliente de la factura.');
    const lines = d.lines.filter((l) => String(l.description || '').trim());
    if (!lines.length) return alert('Añade al menos una línea con descripción.');
    const cust = INV.customers.find((c) => c.id === d.customerId);
    const faltan = ops.missingCustomer(cust);
    if (faltan.length) return alert('Al cliente le faltan datos: ' + faltan.join(', ') + '. Complétalos en la pestaña Clientes.');
    if (ops.missingIssuer().length) return alert('Faltan datos del emisor en Ajustes: ' + ops.missingIssuer().join(', ') + '.');
    if (!validDate(d.date)) return alert('La fecha no es válida.');
    const pendingFiles = Array.from((document.getElementById('inv-ed-file') || {}).files || []);
    try { pendingFiles.forEach(checkUpload); } catch (e) { return alert(e.message); }
    const built = lines.map((l) => buildLine({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, vatRate: l.vatRate }, { includesVat: false, vatRate: parseFloat(d.vatRate) || 0 }));
    const now = new Date().toISOString();
    let inv;
    if (d.id) {
      inv = INV.invoices.find((i) => i.id === d.id);
      if (!inv) return;
      if (inv.date.slice(0, 4) !== d.date.slice(0, 4)) return alert('No se puede cambiar el año de una factura ya numerada.');
      Object.assign(inv, { date: d.date, dueDate: d.dueDate || addDays(d.date, INV.settings.paymentDays), customerId: cust.id, projectId: d.projectId || '', customer: customerSnapshot(cust), lines: built, vatRate: parseFloat(d.vatRate) || 0, irpfRate: parseFloat(d.irpfRate) || 0, paymentMethod: d.paymentMethod, reference: d.reference, notes: d.notes, status: d.status, paidDate: d.status === 'cobrada' ? inv.paidDate || todayISO() : '', updatedAt: now });
      recalc(inv);
      saveUI();
    } else {
      inv = buildInvoice({ customerObj: cust, projectId: d.projectId || '', includesVat: false, date: d.date, dueDate: d.dueDate, vatRate: parseFloat(d.vatRate) || 0, irpfRate: parseFloat(d.irpfRate) || 0, lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, vatRate: l.vatRate })), paymentMethod: d.paymentMethod, reference: d.reference, notes: d.notes, status: d.status });
      ops.addInvoice(inv);
    }
    closeOverlay();
    render();
    viewModal(inv.id);
    if (pendingFiles.length) {
      (async () => {
        for (const f of pendingFiles) {
          try { await uploadFileData(inv.id, { name: f.name, kind: 'factura', data: await readDataUrl(f) }); } catch (e) { alert('No se ha podido adjuntar «' + f.name + '»: ' + e.message); }
        }
        if (overlay) viewModal(inv.id);
        render();
      })();
    }
  }

  // ── Cliente (modal) ───────────────────────────────────────────────────────────────────────────────────
  let customerCb = null;
  function customerModal(id, cb) {
    const c = id ? INV.customers.find((x) => x.id === id) : null;
    customerCb = cb || null;
    openOverlay(
      '<div class="inv-bar"><div><div class="inv-bar-t">' + (c ? 'Editar cliente' : 'Nuevo cliente de facturación') + '</div><div class="inv-bar-s">Estos datos salen en la factura</div></div><div class="inv-bar-a"><button class="inv-x" onclick="LigrowInvoicing.ui.close()" aria-label="Cerrar">×</button></div></div>' +
      '<div class="inv-scroll inv-form" id="inv-cform" data-id="' + (c ? c.id : '') + '"><div class="inv-grid">' +
      field('Nombre o razón social *', 'name', c && c.name) + field('NIF/CIF/NIE *', 'taxId', c && c.taxId) + field('Dirección *', 'address', c && c.address) + field('Código postal *', 'postalCode', c && c.postalCode) + field('Población *', 'city', c && c.city) + field('Provincia', 'province', c && c.province) + field('País', 'country', (c && c.country) || 'España') + field('Email', 'email', c && c.email) + field('Teléfono', 'phone', c && c.phone) + '<div class="modal-field"><div class="modal-lbl">Cliente de Ligrow (se asigna a sus facturas)</div>' + projectSelect((c && c.projectId) || '', 'projectId') + '</div></div>' +
      '<div class="inv-actions">' + (c ? '<button class="modal-cancel danger" onclick="LigrowInvoicing.ui.delCustomer(\'' + c.id + '\')">Eliminar</button>' : '') + '<button class="modal-cancel" onclick="LigrowInvoicing.ui.close()">Cancelar</button><button class="modal-ok" onclick="LigrowInvoicing.ui.saveCustomer()">Guardar cliente</button></div></div>');
  }

  const readForm = (id) => { const out = {}; document.querySelectorAll('#' + id + ' [data-f]').forEach((el) => { out[el.getAttribute('data-f')] = el.value.trim(); }); return out; };

  /** Guarda desde la interfaz: si Supabase rechaza algo, se le dice al usuario (nunca en silencio). */
  function saveUI() {
    return save().then((ok) => { if (!ok && INV.error) alert('No se ha guardado en Supabase: ' + INV.error); return ok; });
  }

  // Registro revisable de documentos de compras y ventas.
  let intakeFile = null, intakeData = '', intakeBusy = false, intakeSuggestions = [], intakeChoice = null;
  const intakeField = (label, key, value, attrs) => '<label class="modal-field"><span class="modal-lbl">' + esc(label) + '</span><input class="modal-in" data-intake="' + key + '" value="' + esc(value == null ? '' : value) + '" ' + (attrs || '') + '></label>';
  function intakeOpen(file, analysis, notice) {
    const a = analysis || {};
    const amount = v => typeof v === 'number' && Number.isFinite(v) ? v : '';
    const own = norm(INV.settings.companyName);
    const suggested = own && norm(a.issuer).includes(own) ? 'sale' : own && norm(a.customer).includes(own) ? 'purchase' : '';
    const projectOptions = clients().map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
    const customers = INV.customers.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
    openOverlay('<div class="inv-bar"><div><div class="inv-bar-t">Revisar factura</div><div class="inv-bar-s">' + esc(file.name) + ' · Comprueba los datos antes de guardar</div></div><button class="inv-x" onclick="LigrowInvoicing.ui.close()" aria-label="Cerrar">×</button></div>' +
      '<div class="inv-scroll inv-form" id="intake-form">' +
      '<p class="intake-note">' + esc(notice || 'Datos sugeridos a partir del documento. El tipo y el estado de pago deben confirmarse.') + (a.payment === 'paid' || a.payment === 'pending' ? '<br><b>Sugerencia de pago:</b> ' + esc(a.payment === 'paid' ? 'pagada / cobrada' : 'pendiente') + (a.paymentEvidence ? ' · ' + esc(a.paymentEvidence) : '') : '') + '</p>' +
      '<div class="inv-grid"><label class="modal-field"><span class="modal-lbl">Tipo de factura *</span><select class="modal-in" data-intake="direction" onchange="LigrowInvoicing.ui.intakeDirection()"><option value="">Selecciona…</option><option value="purchase"' + (suggested === 'purchase' ? ' selected' : '') + '>Recibida · compra a proveedor</option><option value="sale"' + (suggested === 'sale' ? ' selected' : '') + '>Emitida · venta a cliente</option></select></label>' +
      '<label class="modal-field"><span class="modal-lbl">Estado del pago *</span><select class="modal-in" data-intake="payment"><option value="">Selecciona…</option><option value="paid">Pagada / cobrada</option><option value="pending">Pendiente</option></select></label>' +
      intakeField('Número de factura *', 'number', a.number) + intakeField('Fecha *', 'date', a.date, 'type="date"') + intakeField('Emisor / proveedor *', 'issuer', a.issuer) + intakeField('Destinatario de la factura', 'recipient', a.customer) + intakeField('Producto o concepto *', 'product', a.product) + intakeField('Base imponible (€)', 'subtotal', amount(a.subtotal), 'type="number" min="0" step="0.01"') + intakeField('IVA (€)', 'vat', amount(a.vat), 'type="number" min="0" step="0.01"') + intakeField('Tipo de IVA (%)', 'vatRate', amount(a.vatRate), 'type="number" min="0" max="100" step="0.01"') + intakeField('Total con IVA (€) *', 'total', amount(a.total), 'type="number" min="0" step="0.01"') +
      '<label class="modal-field"><span class="modal-lbl">¿Es para un cliente de Ligrow? *</span><select class="modal-in" data-intake="assignment"><option value="">Selecciona…</option><option value="no">No · para Ligrow / sin asignar</option><option value="yes">Sí · asignar a un cliente</option></select></label>' +
      '<label class="modal-field"><span class="modal-lbl">Cliente de Ligrow</span><select class="modal-in" data-intake="project"><option value="">Selecciona…</option>' + projectOptions + '</select></label>' +
      '<label class="modal-field" id="intake-customer"' + (suggested === 'sale' ? '' : ' hidden') + '><span class="modal-lbl">Cliente de facturación (para facturas emitidas) *</span><select class="modal-in" data-intake="customerId"><option value="">Selecciona…</option>' + customers + '</select></label></div>' +
      '<p class="intake-note">El documento se guardará adjunto. Puedes buscar una imagen y confirmar cuál corresponde al producto.</p><button class="ord-btn" type="button" onclick="LigrowInvoicing.ui.findIntakeImages()">Buscar imagen en el catálogo</button><div id="intake-images"></div>' +
      '<div class="inv-actions"><button class="modal-cancel" onclick="LigrowInvoicing.ui.close()">Cancelar</button><button class="modal-ok" id="intake-save" onclick="LigrowInvoicing.ui.intakeSave()">Guardar factura</button></div></div>', true);
  }
  async function beginIntake(file) {
    try { checkUpload(file); } catch (e) { alert(e.message); return; }
    intakeFile = file; intakeSuggestions = []; intakeChoice = null;
    intakeData = await readDataUrl(file);
    openOverlay('<div class="inv-bar"><div class="inv-bar-t">Leyendo la factura…</div><button class="inv-x" onclick="LigrowInvoicing.ui.close()">×</button></div><div class="inv-scroll inv-form"><p>Extrayendo los datos para que puedas revisarlos.</p></div>');
    const r = await call('POST', '/analyze', { data: intakeData });
    if (!overlay || intakeFile !== file) return;
    intakeOpen(file, r.ok && r.data.analysis || {}, r.ok ? '' : (r.message + ' Completa los datos manualmente.'));
    if (r.ok && r.data.analysis && r.data.analysis.issuer && r.data.analysis.product) ui.findIntakeImages();
  }
  const intakeRead = () => { const result = {}; document.querySelectorAll('#intake-form [data-intake]').forEach(e => result[e.dataset.intake] = e.value.trim()); return result; };
  async function intakeSave() {
    if (intakeBusy) return;
    const f = intakeRead(), file = intakeFile, data = intakeData;
    if (!file || !data || !f.direction || !f.payment || !f.assignment || !f.number || !validDate(f.date) || !f.issuer || !f.product || f.total === '' || !Number.isFinite(Number(f.total)) || Number(f.total) < 0) return alert('Completa el tipo, estado de pago, asignación, número, fecha, emisor, concepto y total.');
    if (f.assignment === 'yes' && !clients().some(c => c.id === f.project)) return alert('Selecciona el cliente de Ligrow.');
    const project = f.assignment === 'yes' ? f.project : '';
    intakeBusy = true;
    const button = document.getElementById('intake-save'); if (button) button.disabled = true;
    try {
      if (f.direction === 'purchase') {
        const health = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
        const info = await health.json().catch(() => ({}));
        if (!health.ok || !info.supabaseConfigured) throw new Error('El almacenamiento no está disponible. No se guardará la factura temporalmente.');
        const check = await fetch('/api/suppliers/orders', { credentials: 'same-origin', cache: 'no-store' });
        if (!check.ok) throw new Error('No se pudieron comprobar las facturas existentes.');
        const existing = (await check.json()).orders || [];
        if (existing.some(o => norm(o.invoiceNumber) === norm(f.number) && norm(o.supplierName) === norm(f.issuer))) throw new Error('Ya existe una factura de este proveedor con ese número.');
        const order = { supplierName: f.issuer, concept: f.product, orderDate: f.date, totalAmount: Number(f.total), status: f.payment === 'paid' ? 'Pagado' : 'Recibido', clientId: project, invoiceNumber: f.number, productTitle: f.product, productUrl: intakeChoice ? intakeChoice.url : '', previewImage: intakeChoice ? intakeChoice.image : '', notes: ['Destinatario: ' + f.recipient, f.subtotal !== '' ? 'Base: ' + f.subtotal + ' €' : '', f.vat !== '' ? 'IVA: ' + f.vat + ' €' : ''].filter(Boolean).join(' · '), files: [{ id: uid('f_'), name: file.name, type: file.type, size: file.size, data, createdAt: new Date().toISOString() }] };
        const res = await fetch('/api/suppliers/orders', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(order) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.order) throw new Error(body.message || body.error || 'No se ha podido guardar la compra.');
        if (project && body.order.clientId !== project) throw new Error('La factura se ha guardado, pero el servidor no ha confirmado el cliente. Revisa las migraciones antes de reintentar.');
        if (typeof loadSupplierOrders === 'function') await loadSupplierOrders();
        S.facTab = 'recibidas'; closeOverlay(); render();
      } else {
        if (INV.storage !== 'supabase') throw new Error('El almacenamiento de facturas no está disponible; no se guardará temporalmente.');
        const customer = INV.customers.find(c => c.id === f.customerId);
        if (!customer) throw new Error('Selecciona el cliente de facturación; si no existe, créalo en Datos de clientes.');
        if (f.subtotal === '' || f.vatRate === '') throw new Error('Para importar una factura emitida indica la base y el tipo de IVA.');
        const inv = buildInvoice({ customerObj: customer, projectId: project, number: f.number, date: f.date, includesVat: false, vatRate: Number(f.vatRate), irpfRate: 0, lines: [{ description: f.product, quantity: 1, total: Number(f.subtotal), vatRate: Number(f.vatRate) }], status: f.payment === 'paid' ? 'cobrada' : 'emitida' });
        // Confirmar que está cobrada no implica que el cobro se realizara hoy.
        inv.paidDate = '';
        if (Math.abs(inv.total - Number(f.total)) > 0.01 || (f.vat !== '' && Math.abs(inv.vatTotal - Number(f.vat)) > 0.01)) throw new Error('Los importes no cuadran. Revisa base e IVA; para varios tipos o retenciones usa Nueva factura.');
        if (!await ops.addInvoice(inv)) throw new Error(INV.error || 'No se ha podido guardar la factura.');
        try { await uploadFileData(inv.id, { name: file.name, kind: 'factura', data }); }
        catch (e) { closeOverlay(); render(); throw new Error('La factura se guardó, pero el archivo no se adjuntó: ' + e.message + '. Ábrela y adjúntalo desde Archivos.'); }
        S.facTab = 'facturas'; closeOverlay(); render(); viewModal(inv.id);
      }
    } catch (e) { alert(e.message || 'No se ha podido guardar.'); }
    finally { intakeBusy = false; if (button) button.disabled = false; }
  }
  function receivedTab() {
    const all = ordersOf().filter(o => o.invoiceNumber);
    const q = norm(S.facReceivedSearch), client = S.facReceivedClient || '', status = S.facReceivedStatus || '';
    const rows = all.filter(o => (!client || (client === '__none' ? !o.clientId : o.clientId === client)) && (!status || (status === 'paid' ? o.status === 'Pagado' : o.status !== 'Pagado')) && (!q || norm([o.supplierName,o.invoiceNumber,o.concept,clientName(o.clientId)].join(' ')).includes(q)));
    const paid = all.filter(o => o.status === 'Pagado').reduce((n,o) => n + (Number(o.totalAmount)||0), 0);
    const pending = all.filter(o => o.status !== 'Pagado').reduce((n,o) => n + (Number(o.totalAmount)||0), 0);
    const opts = clients().map(c => '<option value="' + esc(c.id) + '"' + (client === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
    return '<div class="intake-stats"><div><small>Facturas recibidas</small><b>' + all.length + '</b></div><div><small>Pagado</small><b>' + eur(paid) + '</b></div><div><small>Pendiente de pago</small><b>' + eur(pending) + '</b></div></div>' +
      '<div class="pedidos-toolbar"><div class="ped-search">' + ico(ICO.search) + '<input id="received-search" value="' + esc(S.facReceivedSearch || '') + '" placeholder="Buscar proveedor, número o producto…" oninput="LigrowInvoicing.ui.receivedSearch(this)"></div>' +
      selBox('Cliente', '<option value="">Todos</option><option value="__none"' + (client === '__none' ? ' selected' : '') + '>Sin asignar</option>' + opts, 'S.facReceivedClient=this.value;render()') +
      selBox('Pago', '<option value="">Todos</option><option value="paid"' + (status === 'paid' ? ' selected' : '') + '>Pagadas</option><option value="pending"' + (status === 'pending' ? ' selected' : '') + '>Pendientes</option>', 'S.facReceivedStatus=this.value;render()') + '</div>' +
      (rows.length ? '<div class="intake-list">' + rows.map(o => '<article class="intake-card">' + (/^https:\/\//i.test(o.previewImage || '') ? '<img class="intake-thumb" src="' + esc(o.previewImage) + '" alt="Imagen representativa del producto">' : '') + '<div class="intake-card-main"><small>' + esc(o.supplierName) + ' · ' + esc(fmtDate(o.orderDate)) + '</small><h3>' + esc(o.concept) + '</h3><span>Factura ' + esc(o.invoiceNumber) + ' · ' + esc(clientName(o.clientId) || 'Sin cliente asignado') + '</span></div><div><strong>' + eur(o.totalAmount) + '</strong><span class="intake-state">' + (o.status === 'Pagado' ? 'Pagada' : 'Pendiente de pago') + '</span><button class="ord-btn" onclick="LigrowInvoicing.ui.receivedView(\'' + encodeURIComponent(o.id) + '\')">Ver documentos</button></div></article>').join('') + '</div>' : '<div class="pedidos-empty"><div class="pedidos-empty-title">No hay facturas recibidas con estos filtros</div><div class="pedidos-empty-desc">Sube una factura de proveedor para revisarla y asignarla a un cliente.</div></div>');
  }

  const ui = {
    tab(t) { S.facTab = t; render(); if ((t === 'recibidas' || t === 'porcliente') && typeof loadSupplierOrders === 'function') loadSupplierOrders(); },
    search(el) { S.facSearch = el.value; const pos = el.selectionStart; render(); const n = document.getElementById('inv-search-in'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } } },
    arcStatus(v) { S.facArcStatus = v; S.facArcYear = ''; S.facArcQuarter = ''; render(); },
    arcYear(v) { S.facArcYear = v; S.facArcQuarter = ''; render(); },
    arcQuarter(v) { S.facArcQuarter = v; render(); },
    arcSearch(el) { S.facArcSearch = el.value; const pos = el.selectionStart; render(); const n = document.getElementById('inv-arc-search'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } } },
    csv: csvDownload,
    pickCustomer(v) {
      readEditor();
      const c = INV.customers.find((x) => x.id === v);
      if (c && c.projectId && !draft.projectId) {
        draft.projectId = c.projectId;
        const el = document.querySelector('#inv-form [data-f="projectId"]');
        if (el) el.value = c.projectId;
      }
    },
    assignCustomer(customerId, projectId) {
      if (!projectId) return;
      const c = INV.customers.find((x) => x.id === customerId);
      if (!c) return;
      c.projectId = projectId;
      INV.invoices.forEach((i) => { if (i.customerId === customerId && !(i.projectId && clientById(i.projectId))) { i.projectId = projectId; i.updatedAt = new Date().toISOString(); } });
      saveUI();
      render();
    },
    goInvoices(id) { S.facClient = id; S.facTab = 'facturas'; S.facStatus = ''; S.facSearch = ''; render(); },
    goOrders(id) {
      if (typeof selectProj !== 'function') return;
      S.pedidosClient = id;
      selectProj('pv');
      if (typeof setView === 'function') setView('pedidos');
    },
    uploadForAI() {
      const input = document.createElement('input'); input.type = 'file'; input.accept = 'application/pdf,image/jpeg,image/png,image/webp';
      input.onchange = () => { if (input.files && input.files[0]) beginIntake(input.files[0]).catch(e => alert(e.message)); };
      input.click();
    },
    intakeDirection() { const e = document.querySelector('#intake-customer'); if (e) e.hidden = document.querySelector('[data-intake="direction"]').value !== 'sale'; },
    intakeSave,
    findIntakeImages() {
      const f = intakeRead(), box = document.getElementById('intake-images');
      intakeSuggestions = typeof window.lgInvoiceSuggestions === 'function' ? window.lgInvoiceSuggestions(f.issuer, f.product) : [];
      intakeChoice = null;
      if (!intakeSuggestions.length) { box.innerHTML = '<p class="intake-note">No hay una coincidencia con fotografía en el catálogo. Puedes añadirla después desde el pedido.</p>'; return; }
      box.innerHTML = '<p class="intake-note">Selecciona solo si la imagen corresponde al producto. Puede representar la gama y no la personalización exacta.</p><div class="intake-suggestions">' + intakeSuggestions.map((x, i) => '<button class="intake-suggestion" type="button" onclick="LigrowInvoicing.ui.chooseIntakeImage(' + i + ',this)"><img src="' + esc(x.image) + '" alt=""><span>' + esc(x.name) + '</span></button>').join('') + '</div>';
    },
    chooseIntakeImage(index, el) { intakeChoice = intakeSuggestions[index] || null; document.querySelectorAll('.intake-suggestion').forEach(e => e.classList.remove('intake-selected')); if (intakeChoice) el.classList.add('intake-selected'); },
    receivedSearch(el) { S.facReceivedSearch = el.value; const pos = el.selectionStart; render(); const n = document.getElementById('received-search'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } },
    receivedView(id) { const o = ordersOf().find(x => x.id === decodeURIComponent(id)); if (!o) return; if (o.files && o.files.length && typeof openOrderGallery === 'function') openOrderGallery(o.id, 0); else alert('Esta factura no tiene documentos adjuntos.'); },
    attach: attachFile,
    delFile: removeFile,
    diagnose,
    copySql() { const t = document.getElementById('inv-sql'); if (!t) return; t.select(); try { navigator.clipboard.writeText(t.value).then(() => alert('SQL copiado. Pégalo en Supabase → SQL Editor y pulsa Run.')); } catch (e) { document.execCommand('copy'); alert('SQL copiado.'); } },
    view: viewModal,
    edit: openEditor,
    close: closeOverlay,
    addLine() { readEditor(); draft.lines.push({ description: '', quantity: 1, unitPrice: 0, vatRate: parseFloat(draft.vatRate) || 0, net: 0, vat: 0, total: 0 }); document.getElementById('inv-lines').innerHTML = draft.lines.map(lineRow).join(''); },
    rmLine(i) { readEditor(); if (draft.lines.length > 1) draft.lines.splice(i, 1); document.getElementById('inv-lines').innerHTML = draft.lines.map(lineRow).join(''); readEditor(); },
    saveInvoice: saveInvoiceFromEditor,
    setStatus(id, status) {
      const r = findInvoice(id);
      if (!r.ok) return;
      r.value.status = status;
      r.value.paidDate = status === 'cobrada' ? todayISO() : '';
      r.value.updatedAt = new Date().toISOString();
      saveUI();
      render();
      viewModal(id);
    },
    del(id) {
      const r = findInvoice(id);
      if (!r.ok) return;
      if (!confirm('¿Eliminar la factura ' + r.value.number + '? Dejará un hueco en la numeración; para descartarla es mejor anularla.')) return;
      ops.removeInvoice(id).then((ok) => { if (!ok && INV.error) alert('No se ha podido eliminar en Supabase: ' + INV.error); });
      closeOverlay();
      render();
    },
    customer: (id) => customerModal(id),
    newCustomerFromEditor() { readEditor(); const keep = clone(draft); customerModal(null, (c) => { draft = keep; draft.customerId = c.id; const o = openOverlay(editorHtml(), true); o.addEventListener('input', readEditor); }); },
    saveCustomer() {
      const data = readForm('inv-cform');
      const faltan = missing(data, CUSTOMER_REQUIRED);
      if (faltan.length) return alert('Faltan datos: ' + faltan.join(', ') + '.');
      const id = document.getElementById('inv-cform').getAttribute('data-id');
      let c;
      if (id) { c = INV.customers.find((x) => x.id === id); Object.assign(c, data); }
      else c = ops.addCustomer(data);
      saveUI();
      const cb = customerCb;
      customerCb = null;
      closeOverlay();
      render();
      if (cb) cb(c);
    },
    delCustomer(id) {
      const c = INV.customers.find((x) => x.id === id);
      if (!c || !confirm('¿Eliminar al cliente «' + c.name + '»? Sus facturas se conservan.')) return;
      INV.customers = INV.customers.filter((x) => x.id !== id);
      saveUI();
      closeOverlay();
      render();
    },
    saveSettings() {
      const f = readForm('inv-settings-form');
      ['defaultVatRate', 'defaultIrpfRate', 'paymentDays', 'startNumber'].forEach((k) => { f[k] = Number(f[k]); if (!Number.isFinite(f[k])) delete f[k]; });
      Object.assign(INV.settings, f);
      saveUI().then(() => alert(INV.error ? '' : 'Ajustes guardados.'));
      render();
    }
  };

  /** Cifras para el Dashboard (sin anuladas ni borradores). */
  function stats() {
    const now = new Date();
    const y = String(now.getFullYear());
    const q = Math.floor(now.getMonth() / 3) + 1;
    const live = INV.invoices.filter((i) => i.status === 'emitida' || i.status === 'cobrada');
    const inQ = live.filter((i) => yOf(i.date) === y && qOf(i.date) === q);
    const inY = live.filter((i) => yOf(i.date) === y);
    const pend = live.filter((i) => i.status === 'emitida');
    const by = (a, b) => String(b.date).localeCompare(String(a.date)) || numCmp(a.number, b.number);
    return {
      loaded: INV.loaded, error: INV.error, storage: INV.storage, year: y, quarter: q, quarterLabel: QN[q - 1] + ' ' + y,
      billedQuarter: sumOf(inQ, 'total'), billedQuarterBase: sumOf(inQ, 'subtotal'), countQuarter: inQ.length,
      paidQuarter: sumOf(inQ.filter((i) => i.status === 'cobrada'), 'total'),
      billedYear: sumOf(inY, 'total'), paidYear: sumOf(inY.filter((i) => i.status === 'cobrada'), 'total'), countYear: inY.length,
      vatQuarter: sumOf(inQ, 'vatTotal'), irpfQuarter: sumOf(inQ, 'irpf'),
      pendingTotal: sumOf(pend, 'total'), pendingCount: pend.length,
      overdue: pend.filter((i) => i.dueDate && i.dueDate < todayISO()).sort(by),
      pending: pend.slice().sort((a, b) => String(a.dueDate || a.date).localeCompare(String(b.dueDate || b.date))),
      recent: live.slice().sort(by).slice(0, 5)
    };
  }

  window.LigrowInvoicing = { stats, INV, calc, ops, ui, nav, print: printInvoice, invoiceHtml, view: viewModal, load, save, STATUSES, STATUS_LABEL, eur, fmtDate, refresh: () => { if (S.navView === 'facturas') render(); } };
  // La sección del menú llama a navFacturas() / invoicingBadge() desde index.html
  window.navFacturas = nav;
  window.invoicingBadge = () => INV.invoices.filter((i) => i.status === 'emitida').length;

  if (S.navView === 'facturas' || S.navView === 'dashboard') setTimeout(() => render(), 0);

  // Sincronización entre dispositivos mientras se mira la sección de facturas
  setInterval(() => { if (S.currentUser && S.currentUser.role === 'admin' && (S.navView === 'facturas' || S.navView === 'dashboard') && !overlay) load(true); }, 30000);
})(typeof window !== 'undefined' ? window : globalThis);

