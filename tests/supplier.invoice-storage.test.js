const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function supplierStore(missing) {
  const written = [];
  const supabase = { from() { return { upsert(row) { written.push(row); return { select() { return { async single() {
    if (Object.hasOwn(row, missing)) return { error:{ message:'column ' + missing + ' does not exist' } };
    return { data:row, error:null };
  } }; } }; } }; } };
  const context = { module:{ exports:{} }, exports:{}, process:{ env:{ SUPABASE_URL:'x', SUPABASE_SERVICE_KEY:'x' } }, console:{ error(){} }, require(name) {
    if (name === 'uuid') return { v4: () => '11111111-1111-4111-8111-111111111111' };
    if (name === '../config/database') return supabase;
    throw new Error(name);
  } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/services/supplier.service.js'), 'utf8'), context);
  return { svc:context.module.exports, written };
}
const order = { supplierName:'Realisaprint', concept:'Tarjetas', clientId:'eva', status:'Recibido', invoiceNumber:'1852891' };

test('una columna opcional antigua no elimina la asignación al cliente', async () => {
  const s = supplierStore('delivery_status');
  const saved = await s.svc.createOrder(order);
  assert.equal(saved.clientId, 'eva'); assert.equal(s.written[1].client_id, 'eva');
});
test('si falta la columna de cliente no finge haberlo guardado', async () => {
  const s = supplierStore('client_id');
  await assert.rejects(s.svc.createOrder(order), /No se ha podido guardar/);
  assert.equal(s.written[1].client_id, 'eva');
});
