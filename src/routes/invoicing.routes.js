const fs = require('fs');
const path = require('path');
const express = require('express');
const { requireAdmin } = require('../middleware/session-auth.middleware');
const { getInvoicingService, InvoicingError, MIGRATION } = require('../services/invoicing.service');

const router = express.Router();

// La facturación solo la gestionan los administradores.
router.use(requireAdmin);
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (error) {
    if (error instanceof InvoicingError) return res.status(error.status).json({ error: error.code, message: error.message });
    console.error('[invoicing] error inesperado', error);
    res.status(500).json({ error: 'internal', message: 'No se ha podido completar la operación.' });
  }
};

const svc = () => getInvoicingService();

router.get('/', handle(() => svc().getAll()));
router.get('/diagnose', handle(() => svc().diagnose()));
// SQL de instalación (para copiarlo desde la propia pantalla de Facturas si faltan tablas).
router.get('/schema.sql', (req, res) => {
  try {
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations', path.basename(MIGRATION)), 'utf8');
    res.type('text/plain; charset=utf-8').send(sql);
  } catch (error) {
    res.status(404).json({ error: 'not_found', message: 'No se encuentra el SQL en el servidor: está en ' + MIGRATION + ' del repositorio.' });
  }
});
router.put('/invoices/:id/files/:fid', handle(async (req) => ({ file: await svc().saveFile(req.params.id, req.params.fid, req.body) })));
router.get('/files/:fid', async (req, res) => {
  try {
    const f = await svc().getFile(req.params.fid);
    const m = /^data:[^;]+;base64,(.*)$/s.exec(f.data);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', 'inline; filename*=UTF-8\'\'' + encodeURIComponent(f.name));
    res.send(Buffer.from(m ? m[1] : '', 'base64'));
  } catch (error) {
    if (error instanceof InvoicingError) return res.status(error.status).json({ error: error.code, message: error.message });
    console.error('[invoicing] error inesperado', error);
    res.status(500).json({ error: 'internal', message: 'No se ha podido leer el archivo.' });
  }
});
router.delete('/files/:fid', handle(async (req) => { await svc().deleteFile(req.params.fid); return { ok: true }; }));
router.put('/settings', handle(async (req) => ({ settings: await svc().saveSettings(req.body) })));
router.put('/customers/:id', handle(async (req) => ({ customer: await svc().saveCustomer(req.params.id, req.body) })));
router.delete('/customers/:id', handle(async (req) => { await svc().deleteCustomer(req.params.id); return { ok: true }; }));
router.put('/invoices/:id', handle(async (req) => ({ invoice: await svc().saveInvoice(req.params.id, req.body) })));
router.delete('/invoices/:id', handle(async (req) => { await svc().deleteInvoice(req.params.id); return { ok: true }; }));

module.exports = router;
