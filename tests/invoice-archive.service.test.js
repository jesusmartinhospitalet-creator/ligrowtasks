const test = require('node:test');
const assert = require('node:assert/strict');
const { createInvoiceArchive, classify, VAULT_ID } = require('../src/services/invoice-archive.service');

function fakeDb() {
  const tables = { invoices:[], invoice_files:[] };
  return { tables, from(table) {
    const state={op:'select', filters:[], payload:null, single:false};
    const run=()=>{
      const rows=tables[table], matches=row=>state.filters.every(([k,v])=>row[k]===v);
      if(state.op==='select'){const found=rows.filter(matches);return {data:state.single?(found[0]||null):found,error:null};}
      if(state.op==='insert'){
        const incoming=Array.isArray(state.payload)?state.payload:[state.payload];
        if(incoming.some(row=>rows.some(r=>r.id===row.id))) return {data:null,error:{code:'23505',message:'duplicate key'}};
        rows.push(...incoming.map(row=>({...row,created_at:row.created_at||new Date().toISOString()})));return {data:null,error:null};
      }
      if(state.op==='update'){const found=rows.filter(matches);found.forEach(row=>Object.assign(row,state.payload));return {data:state.single?(found[0]||null):found,error:null};}
    };
    const b={select(){return b;},eq(k,v){state.filters.push([k,v]);return b;},order(){return b;},maybeSingle(){state.single=true;return b;},insert(v){state.op='insert';state.payload=v;return b;},update(v){state.op='update';state.payload=v;return b;},then(resolve,reject){return Promise.resolve(run()).then(resolve,reject);}};
    return b;
  }};
}
const sample={name:'ejemplo.pdf',data:'data:application/pdf;base64,'+Buffer.from('%PDF-1.4 example').toString('base64'),analysis:{issuer:'Imprenta',issuerTaxId:'X123',customer:'Ligrow',number:'42',date:'2026-10-23',product:'Tarjetas',summary:'Mil tarjetas',transcription:'Factura 42\nTarjetas',subtotal:25.60,vat:5.38,total:30.98}};
const own={companyName:'Ligrow',taxId:'Y123'};

test('guarda el original y la transcripción sin generar facturas ni pedidos contables',async()=>{
  const db=fakeDb(), svc=createInvoiceArchive(db); const result=await svc.create(sample,own);
  assert.equal(result.document.type,'pagada');assert.equal(result.document.clientId,'');assert.equal(result.document.total,30.98);
  assert.equal(db.tables.invoices.length,1);assert.equal(db.tables.invoices[0].id,VAULT_ID);assert.equal(db.tables.invoices[0].status,'borrador');
  assert.equal(db.tables.invoice_files.length,2);const list=await svc.list();assert.equal(list.length,1);assert.equal(list[0].transcription,'Factura 42\nTarjetas');
  assert.equal((await svc.file(result.document.id)).data,sample.data);
});
test('repetir el mismo archivo no duplica ni borra su cliente',async()=>{
  const db=fakeDb(),svc=createInvoiceArchive(db),first=await svc.create(sample,own);
  await svc.assign(first.document.id,'eva');const again=await svc.create(sample,own);
  assert.equal(again.duplicate,true);assert.equal(again.document.clientId,'eva');assert.equal(db.tables.invoice_files.length,2);
});
test('distingue el emisor propio por NIF o nombre, sin inventar emisor ausente',()=>{
  assert.equal(classify({issuer:'Jesús',issuerTaxId:'Y123'},own),'emitida');
  assert.equal(classify({issuer:'Persona',issuerTaxId:'ESB12345678'},{taxId:'B12345678'}),'emitida');
  assert.equal(classify({issuer:'Ligrow Marketing Agency'},own),'emitida');
  assert.equal(classify({issuer:'Imprenta',issuerTaxId:'X123'},own),'pagada');
  assert.equal(classify({},own),'sin_identificar');
});
test('rechaza documentos ilegibles y formatos incorrectos sin crear registros',async()=>{
  const db=fakeDb(),svc=createInvoiceArchive(db);
  await assert.rejects(svc.create({...sample,analysis:{}},own),/No se pudo leer/);
  await assert.rejects(svc.create({...sample,data:'data:application/pdf;base64,YWJj'},own),/archivo no se puede leer/);
  assert.equal(db.tables.invoices.length,0);assert.equal(db.tables.invoice_files.length,0);
});
