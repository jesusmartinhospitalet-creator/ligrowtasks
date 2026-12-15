const { v4: uuidv4 } = require('uuid');
const supabase = require('../config/database');

function cleanText(value, maxLength = 2000) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function normalizeRates(rates) {
  if (!Array.isArray(rates)) return [];

  return rates
    .map((rate) => ({
      prod: cleanText(rate?.prod, 300),
      qty: cleanText(rate?.qty, 120),
      price: cleanText(rate?.price, 120)
    }))
    .filter((rate) => rate.prod || rate.qty || rate.price);
}

function mapCategory(row) {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon || '📁',
    position: row.position
  };
}

function mapSupplier(row) {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    supplierType: row.supplier_type || '',
    email: row.email || '',
    phone: row.phone || '',
    website: row.website || '',
    paymentTerms: row.payment_terms || '',
    leadTime: row.lead_time || '',
    rates: Array.isArray(row.rates) ? row.rates : [],
    productList: row.product_list || '',
    highlightNote: row.highlight_note || '',
    catalogSyncedAt: row.catalog_synced_at || null,
    catalogStatus: row.catalog_status || '',
    position: row.position
  };
}

async function listSupplierDirectory() {
  const [categoriesResult, suppliersResult] = await Promise.all([
    supabase.from('supplier_categories').select('*').order('position', { ascending: true }).order('created_at', { ascending: true }),
    supabase.from('suppliers').select('*').order('position', { ascending: true }).order('created_at', { ascending: true })
  ]);

  if (categoriesResult.error) throw categoriesResult.error;
  if (suppliersResult.error) throw suppliersResult.error;

  const suppliersByCategory = new Map();
  (suppliersResult.data || []).forEach((row) => {
    const supplier = mapSupplier(row);
    const current = suppliersByCategory.get(supplier.categoryId) || [];
    current.push(supplier);
    suppliersByCategory.set(supplier.categoryId, current);
  });

  return (categoriesResult.data || []).map((row) => {
    const category = mapCategory(row);
    return { ...category, suppliers: suppliersByCategory.get(category.id) || [] };
  });
}

async function nextPosition(table, filterColumn, filterValue) {
  let query = supabase.from(table).select('position').order('position', { ascending: false }).limit(1);
  if (filterColumn) query = query.eq(filterColumn, filterValue);
  const { data, error } = await query;
  if (error) throw error;
  return Number(data?.[0]?.position || 0) + 1;
}

async function createCategory(input) {
  const name = cleanText(input?.name, 120);
  if (!name) throw new Error('El nombre de la categoría es obligatorio.');

  const row = {
    id: uuidv4(),
    name,
    icon: cleanText(input?.icon, 16) || '📁',
    position: await nextPosition('supplier_categories')
  };

  const { data, error } = await supabase.from('supplier_categories').insert(row).select().single();
  if (error) throw error;
  return mapCategory(data);
}

async function removeCategory(categoryId) {
  const { error } = await supabase.from('supplier_categories').delete().eq('id', categoryId);
  if (error) throw error;
}

function supplierPayload(input, categoryId) {
  const name = cleanText(input?.name, 180);
  if (!name) throw new Error('El nombre del proveedor es obligatorio.');

  return {
    category_id: categoryId || input?.categoryId,
    name,
    supplier_type: cleanText(input?.supplierType, 180),
    email: cleanText(input?.email, 240),
    phone: cleanText(input?.phone, 120),
    website: cleanText(input?.website, 500),
    payment_terms: cleanText(input?.paymentTerms, 180),
    lead_time: cleanText(input?.leadTime, 180),
    rates: normalizeRates(input?.rates),
    product_list: cleanText(input?.productList, 5000),
    highlight_note: cleanText(input?.highlightNote, 1000)
  };
}

async function createSupplier(input) {
  const categoryId = cleanText(input?.categoryId, 80);
  if (!categoryId) throw new Error('Selecciona una categoría.');

  const row = {
    id: uuidv4(),
    ...supplierPayload(input, categoryId),
    position: await nextPosition('suppliers', 'category_id', categoryId)
  };

  const { data, error } = await supabase.from('suppliers').insert(row).select().single();
  if (error) throw error;
  return mapSupplier(data);
}

async function updateSupplier(supplierId, input) {
  const categoryId = cleanText(input?.categoryId, 80);
  if (!categoryId) throw new Error('Selecciona una categoría.');

  const { data, error } = await supabase
    .from('suppliers')
    .update(supplierPayload(input, categoryId))
    .eq('id', supplierId)
    .select()
    .single();

  if (error) throw error;
  return mapSupplier(data);
}

async function removeSupplier(supplierId) {
  const { error } = await supabase.from('suppliers').delete().eq('id', supplierId);
  if (error) throw error;
}

function orderDateOf(row) {
  const raw = row.order_date || row.orderDate;
  if (!raw) return new Date().toISOString().slice(0, 10);
  return typeof raw === 'string' ? raw.slice(0, 10) : new Date(raw).toISOString().slice(0, 10);
}

function mapOrder(row) {
  return {
    id: row.id,
    supplierId: row.supplier_id || row.supplierId || null,
    supplierName: row.supplier_name || row.supplierName || 'Proveedor',
    categoryName: row.category_name || row.categoryName || '',
    concept: row.concept || '',
    orderDate: orderDateOf(row),
    totalAmount: Number(row.total_amount != null ? row.total_amount : (row.totalAmount || 0)),
    status: row.status || 'Pagado',
    deliveryStatus: row.delivery_status || row.deliveryStatus || '',
    productUrl: row.product_url || row.productUrl || '',
    previewImage: row.preview_image || row.previewImage || '',
    productTitle: row.product_title || row.productTitle || '',
    clientId: row.client_id || row.clientId || '',
    invoiceNumber: row.invoice_number || row.invoiceNumber || '',
    notes: row.notes || '',
    files: Array.isArray(row.files) ? row.files : [],
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    updatedAt: row.updated_at || row.updatedAt || new Date().toISOString()
  };
}

// Pedidos de demostración que traía la app (datos inventados): ya no se siembran y se ocultan si quedan en la base de datos.
const DEMO_ORDER_IDS = new Set(['4a1e9b20-cc8d-4e1a-92de-002000000001', '4a1e9b20-cc8d-4e1a-92de-002000000002', '4a1e9b20-cc8d-4e1a-92de-002000000003']);
const isDemoOrder = (o) => DEMO_ORDER_IDS.has(o && o.id);

const FALLBACK_ORDERS = [];

// La tabla usa ids uuid. El navegador y el asistente generaban ids tipo «ord_…», que la base de datos rechazaba:
// el pedido «se guardaba» solo en la memoria temporal del servidor y desaparecía al recargar. Ahora el servidor
// asigna un uuid cuando el id recibido no lo es, y el cliente adopta el id devuelto.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const dbReady = () => Boolean(supabase && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

class OrderStorageError extends Error {
  constructor(message) { super(message); this.name = 'OrderStorageError'; this.status = 502; }
}
const storageMessage = (error) => 'No se ha podido guardar el pedido en Supabase: ' + String((error && error.message) || 'error desconocido') + '. Revisa que las migraciones de supplier_orders estén ejecutadas.';

let HAS_MODIFIED_ORDERS = false;

// La tabla supplier_orders es la fuente de verdad de los pedidos. Antes se volcaba además una copia en
// workspace_sync con la memoria temporal de cada instancia (y con nombres de columna de la BD), lo que mostraba
// pedidos sin fecha ni proveedor y pisaba la lista real: esa copia la mantiene ahora solo el navegador.

async function listOrders() {
  if (supabase && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    // 1. Intentar leer de la tabla dedicada supplier_orders
    try {
      const { data, error } = await supabase
        .from('supplier_orders')
        .select('*')
        .order('order_date', { ascending: false })
        .order('created_at', { ascending: false });

      // Si la tabla existe, es la fuente de verdad (aunque esté vacía).
      if (!error && Array.isArray(data)) {
        return data.filter((row) => !isDemoOrder(row)).map(mapOrder);
      }
    } catch (e) {
      console.warn('[supplier.service] listOrders Supabase query warning:', e.message);
    }

    // 2. Si la tabla no existe o no tiene registros aún, consultar workspace_sync para 'pv'
    try {
      const { data: syncRow, error: syncError } = await supabase
        .from('workspace_sync')
        .select('payload')
        .eq('client_id', 'pv')
        .maybeSingle();

      if (!syncError && syncRow?.payload && Array.isArray(syncRow.payload.orders)) {
        return syncRow.payload.orders.filter((row) => !isDemoOrder(row)).map(mapOrder);
      }
    } catch (e) {
      console.warn('[supplier.service] listOrders workspace_sync query warning:', e.message);
    }
  }

  // 3. Si ya se han modificado órdenes en esta sesión o servidor, respetar el estado actual (incluso si está vacío)
  if (HAS_MODIFIED_ORDERS) {
    return FALLBACK_ORDERS.map(mapOrder);
  }

  return FALLBACK_ORDERS.map(mapOrder);
}

// La columna delivery_status se añade con la migración 20261122_supplier_orders_delivery.sql.
// Si todavía no existe, se reintenta sin ella para no perder el pedido (el estado de entrega
// sigue guardándose en el espacio de trabajo sincronizado).
const OPTIONAL_COLUMNS = ['delivery_status', 'product_url', 'preview_image', 'product_title', 'client_id'];

function isMissingDeliveryColumn(error) {
  const text = String((error && (error.message || error.details)) || '');
  return Boolean(error) && OPTIONAL_COLUMNS.some((col) => text.includes(col));
}

function withoutDeliveryStatus(row) {
  const rest = { ...row };
  OPTIONAL_COLUMNS.forEach((col) => delete rest[col]);
  return rest;
}

const productFields = (input) => ({
  product_url: cleanText(input?.productUrl !== undefined ? input.productUrl : input?.product_url, 800),
  preview_image: cleanText(input?.previewImage !== undefined ? input.previewImage : input?.preview_image, 1500),
  product_title: cleanText(input?.productTitle !== undefined ? input.productTitle : input?.product_title, 300)
});

async function createOrder(input) {
  HAS_MODIFIED_ORDERS = true;
  const supplierName = cleanText(input?.supplierName || input?.supplier_name, 180);
  const concept = cleanText(input?.concept, 300);
  if (!concept) throw new Error('El concepto del pedido es obligatorio.');
  if (!supplierName) throw new Error('El proveedor es obligatorio.');

  const requestedId = input?.id;
  const supplierRef = input?.supplierId || input?.supplier_id || null;
  const row = {
    id: isUuid(requestedId) ? requestedId : uuidv4(),
    supplier_id: isUuid(supplierRef) ? supplierRef : null,
    supplier_name: supplierName,
    category_name: cleanText(input?.categoryName || input?.category_name, 100),
    concept,
    order_date: input?.orderDate || input?.order_date || new Date().toISOString().slice(0, 10),
    total_amount: Number(input?.totalAmount != null ? input.totalAmount : (input?.total_amount || 0)),
    status: cleanText(input?.status, 50) || 'Pagado',
    delivery_status: cleanText(input?.deliveryStatus || input?.delivery_status, 30),
    ...productFields(input),
    client_id: cleanText(input?.clientId !== undefined ? input.clientId : input?.client_id, 60),
    invoice_number: cleanText(input?.invoiceNumber || input?.invoice_number, 100),
    notes: cleanText(input?.notes, 5000),
    files: Array.isArray(input?.files) ? input.files : [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  if (dbReady()) {
    let data;
    let error;
    try {
      ({ data, error } = await supabase.from('supplier_orders').upsert(row, { onConflict: 'id' }).select().single());
      if (error && isMissingDeliveryColumn(error)) {
        // Nunca quitar silenciosamente el cliente ni la imagen seleccionada al importar una factura.
        const retry = withoutDeliveryStatus(row);
        if (row.client_id) retry.client_id = row.client_id;
        if (row.product_url || row.preview_image) {
          retry.product_url = row.product_url;
          retry.preview_image = row.preview_image;
          retry.product_title = row.product_title;
        }
        ({ data, error } = await supabase.from('supplier_orders').upsert(retry, { onConflict: 'id' }).select().single());
      }
    } catch (e) {
      error = e;
    }
    // Si hay Supabase y falla, se avisa: antes se daba por bueno y el pedido se perdía al recargar.
    if (error || !data) {
      console.error('[supplier.service] createOrder: no se pudo guardar en Supabase:', error && error.message);
      throw new OrderStorageError(storageMessage(error));
    }
    FALLBACK_ORDERS.unshift(row);
    return { ...mapOrder({ delivery_status: row.delivery_status, product_url: row.product_url, preview_image: row.preview_image, product_title: row.product_title, ...data }), replacesId: requestedId && requestedId !== row.id ? requestedId : undefined };
  }

  FALLBACK_ORDERS.unshift(row);
  return { ...mapOrder(row), replacesId: requestedId && requestedId !== row.id ? requestedId : undefined };
}

async function updateOrder(orderId, input) {
  HAS_MODIFIED_ORDERS = true;
  // Pedido con id antiguo (no uuid): nunca llegó a la base de datos. Se crea ahora y se devuelve su id real.
  if (dbReady() && !isUuid(orderId)) {
    return createOrder({ ...input, id: orderId });
  }
  const existingIdx = FALLBACK_ORDERS.findIndex(o => o.id === orderId);
  const updateData = {
    supplier_id: input?.supplierId !== undefined ? input.supplierId : input?.supplier_id,
    supplier_name: input?.supplierName !== undefined ? cleanText(input.supplierName, 180) : cleanText(input?.supplier_name, 180),
    category_name: input?.categoryName !== undefined ? cleanText(input.categoryName, 100) : cleanText(input?.category_name, 100),
    concept: cleanText(input?.concept, 300),
    order_date: input?.orderDate || input?.order_date,
    total_amount: Number(input?.totalAmount != null ? input.totalAmount : (input?.total_amount || 0)),
    status: cleanText(input?.status, 50) || 'Pagado',
    invoice_number: cleanText(input?.invoiceNumber !== undefined ? input.invoiceNumber : input?.invoice_number, 100),
    notes: cleanText(input?.notes, 5000),
    files: Array.isArray(input?.files) ? input.files : [],
    updated_at: new Date().toISOString()
  };
  if (input?.deliveryStatus !== undefined || input?.delivery_status !== undefined) {
    updateData.delivery_status = cleanText(input.deliveryStatus !== undefined ? input.deliveryStatus : input.delivery_status, 30);
  }
  if (input?.clientId !== undefined || input?.client_id !== undefined) {
    updateData.client_id = cleanText(input.clientId !== undefined ? input.clientId : input.client_id, 60);
  }
  if (['productUrl', 'product_url', 'previewImage', 'preview_image', 'productTitle', 'product_title'].some((k) => input?.[k] !== undefined)) {
    Object.assign(updateData, productFields(input));
  }

  if (dbReady()) {
    let data;
    let error;
    try {
      const run = (payload) => supabase
        .from('supplier_orders')
        .update(payload)
        .eq('id', orderId)
        .select()
        .maybeSingle();
      ({ data, error } = await run(updateData));
      if (error && isMissingDeliveryColumn(error)) {
        ({ data, error } = await run(withoutDeliveryStatus(updateData)));
      }
    } catch (e) {
      error = e;
    }
    if (error) {
      console.error('[supplier.service] updateOrder: no se pudo guardar en Supabase:', error.message);
      throw new OrderStorageError(storageMessage(error));
    }
    // El pedido no existía en la tabla (id uuid desconocido): se crea con los datos recibidos.
    if (!data) return createOrder({ ...input, id: orderId });
    if (existingIdx !== -1) FALLBACK_ORDERS[existingIdx] = { ...FALLBACK_ORDERS[existingIdx], ...updateData };
    return mapOrder({ delivery_status: updateData.delivery_status, product_url: updateData.product_url, preview_image: updateData.preview_image, product_title: updateData.product_title, ...data });
  }

  if (existingIdx !== -1) {
    FALLBACK_ORDERS[existingIdx] = { ...FALLBACK_ORDERS[existingIdx], ...updateData };
    return mapOrder(FALLBACK_ORDERS[existingIdx]);
  }

  const updatedRecord = { id: orderId, ...updateData };
  FALLBACK_ORDERS.unshift(updatedRecord);
  return mapOrder(updatedRecord);
}

async function removeOrder(orderId) {
  HAS_MODIFIED_ORDERS = true;
  if (supabase && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    try {
      await supabase.from('supplier_orders').delete().eq('id', orderId);
    } catch (e) {
      console.warn('[supplier.service] removeOrder Supabase delete warning:', e.message);
    }
  }

  const idx = FALLBACK_ORDERS.findIndex(o => o.id === orderId);
  if (idx !== -1) {
    FALLBACK_ORDERS.splice(idx, 1);
  }
}

module.exports = {
  listSupplierDirectory,
  createCategory,
  removeCategory,
  createSupplier,
  updateSupplier,
  removeSupplier,
  listOrders,
  createOrder,
  updateOrder,
  removeOrder
};

