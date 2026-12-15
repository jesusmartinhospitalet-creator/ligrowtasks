const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const calc = require('../public/invoice-calc');

function setup(existing = []) {
  const alerts = [], requests = [], fields = {};
  const client = { id: 'eva', name: 'Eva Márquez Soulcare', type: 'cliente' };
  const invoice = { name: 'factura.pdf', type: 'application/pdf', size: 40 };
  const elements = { 'intake-images': { innerHTML: '' }, 'intake-save': { disabled: false } };
  const node = () => ({ innerHTML: '', addEventListener() {}, remove() {}, classList: { add() {}, remove() {} } });
  const doc = {
    readyState: 'complete',
    body: { appendChild() {} }, head: { appendChild() {} },
    createElement(tag) {
      if (tag === 'input') return { files: [invoice], click() { this.onchange(); } };
      return node();
    },
    getElementById(id) { return elements[id] || null; },
    querySelector() { return null; },
    querySelectorAll(selector) { return selector.includes('[data-intake]') ? Object.entries(fields).map(([k,v]) => ({ dataset: { intake:k }, value:String(v) })) : []; }
  };
  const response = (data, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => data });
  const ctx = {
    document: doc, console, URL, Number, Date, Math, JSON, Map, Set, Promise,
    LigrowInvoiceCalc: calc, DATA: [client, { type: 'proveedor', orders: [] }], S: { currentUser: { role:'admin' } },
    location: { protocol:'https:' }, localStorage: { getItem() { return null; }, setItem() {} },
    render() {}, addEventListener() {}, setInterval() {}, setTimeout() {}, alert(m) { alerts.push(m); },
    FileReader: class { readAsDataURL() { this.result = 'data:application/pdf;base64,JVBERi0xLjQ='; this.onload(); } },
    loadSupplierOrders: async () => {},
    fetch: async (url, opts = {}) => {
      requests.push({ url, opts });
      if (url === '/api/invoicing/analyze') return response({ analysis: {} });
      if (url.startsWith('/api/invoicing/') && opts.method === 'PUT') return response(url.includes('/files/') ? { file: { id:'file-1', invoiceId:'test' } } : {});
      if (url === '/api/health') return response({ supabaseConfigured:true });
      if (url === '/api/suppliers/orders' && !opts.method) return response({ orders:existing });
      if (url === '/api/suppliers/orders' && opts.method === 'POST') return response({ order: { id:'order-1', ...JSON.parse(opts.body) } });
      throw new Error('Unexpected request: ' + url);
    }
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/invoicing.js'), 'utf8'), ctx);
  async function upload() { ctx.LigrowInvoicing.ui.uploadForAI(); await new Promise(resolve => setImmediate(resolve)); }
  return { ctx, fields, requests, alerts, upload };
}

const valid = { direction:'purchase', payment:'pending', assignment:'yes', project:'eva', number:'1852891', date:'2026-10-23', issuer:'Realisaprint', recipient:'Ligrow', product:'Tarjetas de visita', subtotal:'25.60', vat:'5.38', vatRate:'21', total:'30.98' };

test('una factura de proveedor pendiente se guarda con cliente, datos y PDF, sin convertirse en emitida', async () => {
  const t = setup(); await t.upload(); Object.assign(t.fields, valid); await t.ctx.LigrowInvoicing.ui.intakeSave();
  const req = t.requests.find(x => x.url === '/api/suppliers/orders' && x.opts.method === 'POST');
  assert.ok(req); const body = JSON.parse(req.opts.body);
  assert.equal(body.clientId, 'eva'); assert.equal(body.status, 'Recibido'); assert.equal(body.totalAmount, 30.98);
  assert.equal(body.files[0].type, 'application/pdf'); assert.match(body.files[0].data, /^data:application\/pdf;base64,/);
  assert.equal(t.ctx.LigrowInvoicing.INV.invoices.length, 0); assert.deepEqual(t.alerts, []);
});

test('requiere confirmar el estado y evita duplicar el número para el mismo proveedor', async () => {
  const t = setup([{ supplierName:'Realisaprint', invoiceNumber:'1852891' }]); await t.upload(); Object.assign(t.fields, valid, { payment:'' });
  await t.ctx.LigrowInvoicing.ui.intakeSave(); assert.match(t.alerts.pop(), /estado de pago/);
  t.fields.payment = 'paid'; await t.ctx.LigrowInvoicing.ui.intakeSave(); assert.match(t.alerts.pop(), /Ya existe/);
  assert.equal(t.requests.filter(x => x.url === '/api/suppliers/orders' && x.opts.method === 'POST').length, 0);
});


test('una factura emitida conserva su número y adjunto y comprueba que los importes cuadren', async () => {
  const t = setup(); await t.upload();
  const state = t.ctx.LigrowInvoicing.INV;
  state.storage = 'supabase';
  Object.assign(state.settings, { companyName:'Ligrow', taxId:'123', address:'Calle', postalCode:'25700', city:'La Seu' });
  state.customers.push({ id:'billing-eva', name:'Eva Márquez Soulcare', taxId:'1234', address:'Calle', postalCode:'25700', city:'La Seu', country:'España' });
  Object.assign(t.fields, valid, { direction:'sale', issuer:'Ligrow', customerId:'billing-eva', payment:'paid' });
  await t.ctx.LigrowInvoicing.ui.intakeSave();
  assert.equal(state.invoices.length, 1); assert.equal(state.invoices[0].number, '1852891');
  assert.equal(state.invoices[0].status, 'cobrada'); assert.equal(state.invoices[0].total, 30.98); assert.equal(state.invoices[0].paidDate, '');
  assert.ok(t.requests.some(x => /\/files\//.test(x.url) && x.opts.method === 'PUT'));
  assert.equal(t.requests.filter(x => x.url === '/api/suppliers/orders' && x.opts.method === 'POST').length, 0);
});

test('una factura cobrada sin fecha conocida no inventa la fecha de hoy en el servidor', () => {
  const { cleanInvoice } = require('../src/services/invoicing.service');
  const row = cleanInvoice('inv_1', { number:'1', date:'2026-10-23', status:'cobrada', paidDate:'', customer:{ name:'Cliente' }, issuer:{ companyName:'Ligrow' }, lines:[{ description:'Producto', quantity:1, unitPrice:100, net:100, vat:21, vatRate:21 }], vatRate:21, irpfRate:0 });
  assert.equal(row.paid_date, null);
});
