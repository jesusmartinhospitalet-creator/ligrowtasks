const express = require('express');
const supplierService = require('../services/supplier.service');
const catalogService = require('../services/catalog.service');
const { requireAdmin } = require('../middleware/session-auth.middleware');

const router = express.Router();

// Los pedidos incluyen facturas y adjuntos financieros, igual que la sección de facturación.
router.use('/orders', requireAdmin);

router.get('/', async (req, res, next) => {
  try {
    const categories = await supplierService.listSupplierDirectory();
    res.json({ categories });
  } catch (error) {
    next(error);
  }
});

// Catálogo leído de la web de cada proveedor
const catalogFail = (res, error) => res.status(error.status || 500).json({ error: error.message || 'No se ha podido completar la operación.' });

router.get('/catalog', async (req, res) => {
  try {
    res.json(await catalogService.listCatalogItems());
  } catch (error) {
    catalogFail(res, error);
  }
});

router.post('/:id/catalog/sync', async (req, res) => {
  try {
    res.json(await catalogService.syncSupplierCatalog(req.params.id));
  } catch (error) {
    catalogFail(res, error);
  }
});

router.post('/catalog/import', async (req, res) => {
  try {
    res.json({ product: await catalogService.importProductFromUrl(req.body && req.body.url) });
  } catch (error) {
    catalogFail(res, error);
  }
});

router.post('/:id/catalog/items', async (req, res) => {
  try {
    res.status(201).json({ item: await catalogService.addCatalogItem(req.params.id, req.body || {}) });
  } catch (error) {
    catalogFail(res, error);
  }
});

router.put('/:id/catalog/items/:itemId', async (req, res) => {
  try {
    res.json({ item: await catalogService.updateCatalogItem(req.params.id, req.params.itemId, req.body || {}) });
  } catch (error) {
    catalogFail(res, error);
  }
});

router.delete('/:id/catalog/items/:itemId', async (req, res) => {
  try {
    await catalogService.deleteCatalogItem(req.params.id, req.params.itemId);
    res.status(204).end();
  } catch (error) {
    catalogFail(res, error);
  }
});

router.delete('/:id/catalog', async (req, res) => {
  try {
    await catalogService.clearCatalog(req.params.id);
    res.status(204).end();
  } catch (error) {
    catalogFail(res, error);
  }
});

router.post('/categories', async (req, res, next) => {
  try {
    const category = await supplierService.createCategory(req.body);
    res.status(201).json({ category });
  } catch (error) {
    next(error);
  }
});

router.delete('/categories/:id', async (req, res, next) => {
  try {
    await supplierService.removeCategory(req.params.id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const supplier = await supplierService.createSupplier(req.body);
    res.status(201).json({ supplier });
  } catch (error) {
    next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const supplier = await supplierService.updateSupplier(req.params.id, req.body);
    res.json({ supplier });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await supplierService.removeSupplier(req.params.id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

// ── Pedidos / Órdenes a proveedores ────────────────────────────
router.get('/orders', async (req, res, next) => {
  try {
    const orders = await supplierService.listOrders();
    res.json({ orders });
  } catch (error) {
    next(error);
  }
});

router.post('/orders', async (req, res, next) => {
  try {
    const order = await supplierService.createOrder(req.body);
    res.status(201).json({ order });
  } catch (error) {
    if (error && error.name === 'OrderStorageError') return res.status(502).json({ error: 'storage', message: error.message });
    next(error);
  }
});

router.put('/orders/:id', async (req, res, next) => {
  try {
    const order = await supplierService.updateOrder(req.params.id, req.body);
    res.json({ order });
  } catch (error) {
    if (error && error.name === 'OrderStorageError') return res.status(502).json({ error: 'storage', message: error.message });
    next(error);
  }
});

router.delete('/orders/:id', async (req, res, next) => {
  try {
    await supplierService.removeOrder(req.params.id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;

