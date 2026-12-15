// Archivo documental independiente de la facturación contable. Los dos registros por documento se guardan
// en invoice_files (protegida por RLS) bajo un borrador técnico oculto en la API de facturación.
const crypto = require('crypto');
const { InvoicingError } = require('./invoicing.service');
const VAULT_ID = 'ligrow_document_vault_v1';
const VAULT_NUMBER = '__LIGROW_DOCUMENT_VAULT__';
const META_MIME = 'application/x-ligrow-document+json';
const MAX_BYTES = 3 * 1024 * 1024;
const norm = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (value, limit = 1000) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const amount = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

function classify(analysis, settings) {
  const taxId = v => norm(v).replace(/^es(?=[a-z0-9]{8,})/, '');
  const issuer = norm(analysis.issuer), issuerTax = taxId(analysis.issuerTaxId), ownTax = taxId(settings && settings.taxId);
  const ownName = norm(settings && settings.companyName);
  if (issuerTax && ownTax) return issuerTax === ownTax ? 'emitida' : 'pagada';
  if (!issuer) return 'sin_identificar';
  return (issuer.includes('ligrow') || (ownName.length >= 5 && (issuer.includes(ownName) || ownName.includes(issuer)))) ? 'emitida' : 'pagada';
}
function readFile(data) {
  const match = /^data:(application\/pdf|image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!match) throw new InvoicingError(400, 'invalid_file', 'Solo se admiten PDF o imágenes JPG, PNG y WebP.');
  const bytes = Buffer.from(match[2], 'base64'), h = bytes.subarray(0, 12);
  const valid = match[1] === 'application/pdf' ? h.subarray(0,5).toString() === '%PDF-' : match[1] === 'image/jpeg' ? h[0] === 255 && h[1] === 216 : match[1] === 'image/png' ? h.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) : h.subarray(0,4).toString() === 'RIFF' && h.subarray(8,12).toString() === 'WEBP';
  if (!valid || !bytes.length) throw new InvoicingError(400, 'invalid_file', 'El archivo no se puede leer.');
  if (bytes.length > MAX_BYTES) throw new InvoicingError(413, 'file_too_large', 'El archivo supera los 3 MB.');
  return { mime:match[1], bytes, data:String(data) };
}
function cleanedAnalysis(input, settings) {
  const a = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return { issuer:text(a.issuer), issuerTaxId:text(a.issuerTaxId,80), customer:text(a.customer), number:text(a.number,120), date:/^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : '', product:text(a.product,2000), summary:text(a.summary,4000), transcription:text(a.transcription,100000), subtotal:amount(a.subtotal), vat:amount(a.vat), total:amount(a.total), type:classify(a, settings), clientId:'' };
}
const checked = r => { if (r.error) throw new InvoicingError(503, 'storage_error', 'No se ha podido guardar el archivo en Supabase: ' + String(r.error.message || 'error desconocido')); return r.data; };

function createInvoiceArchive(db) {
  function ready() { if (!db) throw new InvoicingError(503, 'storage_unavailable', 'El almacenamiento de facturas no está disponible.'); }
  async function ensureVault() {
    ready();
    const existing = checked(await db.from('invoices').select('id').eq('id',VAULT_ID).maybeSingle());
    if (existing) return;
    const row = { id:VAULT_ID, number:VAULT_NUMBER, status:'borrador', issue_date:'2000-01-01', customer:{ name:'Archivo interno' }, issuer:{ companyName:'Archivo interno' }, lines:[{ description:'Archivo de documentos', quantity:1, unitPrice:0, vatRate:0, net:0, vat:0, total:0 }], subtotal:0, total:0 };
    const result = await db.from('invoices').insert(row);
    if (result.error) {
      // Otra subida simultánea puede haber creado ya el contenedor.
      const again = checked(await db.from('invoices').select('id').eq('id',VAULT_ID).maybeSingle());
      if (!again) checked(result);
    }
  }
  async function getMeta(id) {
    ready();
    if (!/^arc_m_[a-f0-9]{40}$/.test(String(id))) throw new InvoicingError(400, 'invalid_id', 'Documento no válido.');
    const row = checked(await db.from('invoice_files').select('id,name,data,created_at').eq('invoice_id',VAULT_ID).eq('mime',META_MIME).eq('id',id).maybeSingle());
    if (!row) throw new InvoicingError(404, 'not_found', 'No se encuentra la factura.');
    try { return { ...JSON.parse(row.data), id:row.id, name:row.name, createdAt:row.created_at }; }
    catch (_) { throw new InvoicingError(500, 'invalid_document', 'No se ha podido leer la información guardada.'); }
  }
  return {
    async list() {
      ready();
      const rows = checked(await db.from('invoice_files').select('id,name,data,created_at').eq('invoice_id',VAULT_ID).eq('mime',META_MIME).order('created_at',{ascending:false})) || [];
      return rows.map(row => { try { return { ...JSON.parse(row.data), id:row.id, name:row.name, createdAt:row.created_at }; } catch (_) { return null; } }).filter(Boolean);
    },
    async create(input, settings) {
      const file = readFile(input && input.data); const name = text(input && input.name,200) || 'factura';
      const a = cleanedAnalysis(input && input.analysis, settings);
      if (!a.transcription && !a.summary && !a.product && !a.issuer) throw new InvoicingError(422, 'analysis_empty', 'No se pudo leer el documento. Prueba con un archivo más nítido.');
      const hash = crypto.createHash('sha256').update(file.bytes).digest('hex').slice(0,40);
      const id = 'arc_m_' + hash, fileId = 'arc_f_' + hash;
      await ensureVault();
      const existing = checked(await db.from('invoice_files').select('id').eq('id',id).maybeSingle());
      if (existing) return { document:await getMeta(id), duplicate:true };
      const now = new Date().toISOString();
      const rows = [ { id,invoice_id:VAULT_ID,kind:'otro',name,mime:META_MIME,size:0,data:JSON.stringify(a),created_at:now }, { id:fileId,invoice_id:VAULT_ID,kind:'factura',name,mime:file.mime,size:file.bytes.length,data:file.data,created_at:now } ];
      const result = await db.from('invoice_files').insert(rows);
      if (result.error) {
        if (result.error.code === '23505') return { document:await getMeta(id), duplicate:true };
        checked(result);
      }
      return { document:{ id,name,createdAt:now,...a }, duplicate:false };
    },
    async assign(id, clientId) {
      const doc = await getMeta(id); const clean = text(clientId,60);
      if (clean && !/^[a-zA-Z0-9_-]+$/.test(clean)) throw new InvoicingError(400, 'invalid_client', 'Cliente no válido.');
      const { id:ignore, name, createdAt, ...metadata } = doc; metadata.clientId = clean;
      const updated = checked(await db.from('invoice_files').update({ data:JSON.stringify(metadata) }).eq('id',id).eq('invoice_id',VAULT_ID).eq('mime',META_MIME).select('id').maybeSingle());
      if (!updated) throw new InvoicingError(404, 'not_found', 'No se encuentra la factura.');
      return { ...doc,clientId:clean };
    },
    async file(id) {
      await getMeta(id);
      const fileId = id.replace(/^arc_m_/, 'arc_f_');
      const row = checked(await db.from('invoice_files').select('name,mime,data').eq('id',fileId).eq('invoice_id',VAULT_ID).maybeSingle());
      if (!row) throw new InvoicingError(404, 'not_found', 'No se encuentra el archivo original.');
      return row;
    }
  };
}
module.exports = { createInvoiceArchive, VAULT_ID, META_MIME, classify, readFile, cleanedAnalysis };
