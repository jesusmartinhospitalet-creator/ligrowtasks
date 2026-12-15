const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const calc = require('../public/invoice-calc');

function setup({ failAnalyze = false, direction = 'pagada' } = {}) {
  const requests = [], alerts = [];
  const invoice = { name:'factura.pdf', type:'application/pdf', size:20 };
  const document = { readyState:'complete', body:{ appendChild(){} }, head:{ appendChild(){} },
    createElement(tag) { if (tag === 'input') return { files:[invoice], click(){ this.onchange(); } }; return { addEventListener(){},remove(){},classList:{add(){},remove(){}} }; },
    getElementById(){return null;}, querySelector(){return null;}, querySelectorAll(){return [];} };
  const response = (body, ok=true) => ({ ok, status:ok?200:500, json:async()=>body });
  const doc = { id:'arc_m_0123456789012345678901234567890123456789', name:'factura.pdf', type:direction, issuer:'Proveedor', product:'Tarjetas', number:'ABC', date:'2026-10-23', total:30.98, summary:'Tarjetas impresas', transcription:'Texto completo', clientId:'' };
  const ctx = { document, console, URL, Number, Date, Math, JSON, Map, Set, Promise,
    LigrowInvoiceCalc:calc, DATA:[{ id:'eva', type:'cliente', name:'Eva Márquez Soulcare' },{type:'proveedor',orders:[]}], S:{currentUser:{role:'admin'}},
    location:{protocol:'https:'}, localStorage:{getItem(){return null;},setItem(){}},
    render(){}, addEventListener(){}, setInterval(){}, setTimeout(){}, alert(m){alerts.push(m);},
    FileReader:class { readAsDataURL(){this.result='data:application/pdf;base64,JVBERi0xLjQ=';this.onload();} },
    fetch:async(url,opts={}) => {
      requests.push({url,opts});
      if (url === '/api/invoicing/analyze') return failAnalyze ? response({message:'No se pudo leer'},false) : response({analysis:{issuer:'Proveedor',product:'Tarjetas',transcription:'Texto completo'}});
      if (url === '/api/invoicing/documents' && opts.method==='POST') return response({document:doc,duplicate:false});
      if (url.includes('/client') && opts.method==='PUT') return response({document:{...doc,clientId:JSON.parse(opts.body).clientId}});
      if (url === '/api/invoicing/documents' && opts.method==='GET') return response({documents:[]});
      throw new Error('Unexpected request: '+url);
    } };
  ctx.window=ctx; ctx.globalThis=ctx;
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/invoicing.js'),'utf8'),ctx);
  ctx.LigrowInvoicing.INV.loaded = true;
  async function upload(){ctx.LigrowInvoicing.ui.uploadForAI();for(let i=0;i<5;i++) await new Promise(resolve=>setImmediate(resolve));}
  return {ctx,requests,alerts,doc,upload};
}

test('la subida lee y guarda el documento sin solicitar datos manuales',async()=>{
  const t=setup(); await t.upload();
  const req=t.requests.find(r=>r.url==='/api/invoicing/documents'&&r.opts.method==='POST');
  assert.ok(req); const payload=JSON.parse(req.opts.body);
  assert.equal(payload.analysis.transcription,'Texto completo'); assert.match(payload.data,/^data:application\/pdf;base64,/);
  assert.equal(t.ctx.S.facTab,'recibidas'); assert.equal(t.ctx.LigrowInvoicing.INV.invoices.length,0);
  const page=t.ctx.LigrowInvoicing.nav();
  assert.match(page,/Tarjetas impresas/); assert.match(page,/Ver transcripción completa/); assert.match(page,/Eva Márquez Soulcare/);
});
test('una factura emitida por Ligrow aparece en emitidas y se puede asociar después',async()=>{
  const t=setup({direction:'emitida'}); await t.upload(); assert.equal(t.ctx.S.facTab,'facturas');
  const select={value:'eva',disabled:false}; await t.ctx.LigrowInvoicing.ui.archiveAssign(encodeURIComponent(t.doc.id),select);
  const req=t.requests.find(r=>r.url.endsWith('/client')); assert.deepEqual(JSON.parse(req.opts.body),{clientId:'eva'});
  assert.equal(select.disabled,false); assert.match(t.ctx.LigrowInvoicing.nav(),/Cliente actualizado/);
});
test('si falla la lectura informa del error y no guarda una factura vacía',async()=>{
  const t=setup({failAnalyze:true}); await t.upload();
  assert.equal(t.requests.filter(r=>r.url==='/api/invoicing/documents'&&r.opts.method==='POST').length,0);
  assert.match(t.ctx.LigrowInvoicing.nav(),/No se pudo leer/);
});
test('una factura cobrada sin fecha conocida no inventa la fecha de hoy en el servidor',()=>{
  const {cleanInvoice}=require('../src/services/invoicing.service');
  const row=cleanInvoice('inv_1',{number:'1',date:'2026-10-23',status:'cobrada',paidDate:'',customer:{name:'Cliente'},issuer:{companyName:'Ligrow'},lines:[{description:'Producto',quantity:1,unitPrice:100,net:100,vat:21,vatRate:21}],vatRate:21,irpfRate:0});
  assert.equal(row.paid_date,null);
});

test('acepta arrastrar y soltar una factura sin abrir formularios',async()=>{
  const t=setup();let prevented=false;
  t.ctx.LigrowInvoicing.ui.dropInvoice({preventDefault(){prevented=true;},currentTarget:{classList:{remove(){}}},dataTransfer:{files:[{name:'arrastrada.pdf',type:'application/pdf',size:20}]}});
  for(let i=0;i<5;i++) await new Promise(resolve=>setImmediate(resolve));
  assert.equal(prevented,true);
  assert.ok(t.requests.some(r=>r.url==='/api/invoicing/documents'&&r.opts.method==='POST'));
});
