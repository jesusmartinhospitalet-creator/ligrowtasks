/**
 * Herramientas del asistente de IA.
 *
 * Se declaran aquí (JSON puro) para que el servidor las envíe al modelo; se EJECUTAN en el navegador
 * (public/assistant.js) con las mismas estructuras de datos y funciones que usan los botones de la app,
 * así que respetan sus reglas, la sincronización con Supabase y los permisos de la sesión.
 *
 * risk:
 *   read    – solo consulta (o navegación): no cambia datos.
 *   write   – cambia datos y se puede deshacer.
 *   confirm – destructivo o irreversible: la app pide permiso al usuario antes de ejecutarlo.
 */

const text = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'integer', description });
const bool = (description) => ({ type: 'boolean', description });
const oneOf = (values, description) => ({ type: 'string', enum: values, description });
const date = (extra = '') => text(('Fecha en formato AAAA-MM-DD. ' + extra).trim());

const PRIORITY = oneOf(['Alta', 'Media', 'Baja'], 'Prioridad de la tarea: Alta, Media o Baja');
const STATUS = oneOf(
  ['Sin empezar', 'Trabajando', 'Esperando feedback', 'Listo'],
  'Estado (columna del Kanban): Sin empezar, Trabajando, Esperando feedback (esperando al cliente) o Listo (completada)'
);
const CLIENT = text('Cliente (nombre, siglas o id). Por defecto el cliente abierto en pantalla');
const PAY = oneOf(['Pagado', 'Recibido', 'Pendiente'], 'Estado de pago: Pagado, Recibido (factura recibida, pendiente de pagar) o Pendiente');
const DELIVERY = oneOf(['Entregado', 'En curso', 'Pendiente'], 'Estado de entrega: Entregado, En curso o Pendiente');
const LCLIENT = { type: 'string', description: 'Cliente de Ligrow de la barra lateral (nombre) al que se asigna, para ordenar lo que se factura y lo que se compra por cliente. Cadena vacía = quitar la asignación.' };
const INV_REFS = { type: 'array', items: { type: 'string' }, description: 'Identificadores de archivos adjuntos en el chat (adjunto_1…) que se guardan en la factura (por ejemplo el PDF original de una factura ya emitida)' };
const REFS = { type: 'array', items: { type: 'string' }, description: 'Identificadores de los archivos adjuntos en el chat (adjunto_1…) que se guardan en el pedido' };
const money = (description) => ({ type: 'number', description });
const INVOICE_STATUS = oneOf(['borrador', 'emitida', 'cobrada', 'anulada'], 'Estado: borrador, emitida (enviada al cliente), cobrada o anulada');
const LINES = {
  type: 'array',
  description: 'Líneas de la factura',
  items: {
    type: 'object',
    properties: {
      description: text('Descripción del producto o servicio'),
      quantity: { type: 'number', description: 'Cantidad (1 por defecto)' },
      unit_price: money('Precio de UNA unidad'),
      total: money('Importe de TODA la línea (úsalo en lugar de unit_price cuando el usuario da el precio total; el precio unitario se calcula)'),
      vat_rate: { type: 'number', description: 'Tipo de IVA de esta línea (si difiere del general)' }
    },
    required: ['description']
  }
};

const defs = [
  // ---- Lectura ---------------------------------------------------------------------------------
  {
    name: 'get_workspace_summary',
    risk: 'read',
    description: 'Resumen general: clientes con su semáforo, tareas por estado, vencidas, de hoy y de los próximos 7 días, recordatorios pendientes y pedidos a proveedores por pagar o sin entregar. Úsalo para «¿cómo estamos?».'
  },
  {
    name: 'get_current_view',
    risk: 'read',
    description: 'Lo que el usuario está viendo ahora mismo: pantalla, cliente/tarea/pedido abiertos con su detalle completo y el estado visible (pestaña, filtros). Úsalo para «aquí», «esta tarea», «este cliente», «esto que veo».'
  },
  {
    name: 'get_dashboard',
    risk: 'read',
    description: 'Contenido del Dashboard: clientes activos, tareas por estado y, por cliente, sus tareas trabajando y esperando feedback.'
  },
  { name: 'list_clients', risk: 'read', description: 'Lista los clientes con semáforo, responsable y número de tareas por estado.' },
  { name: 'get_client', risk: 'read', description: 'Detalle de un cliente: datos, semáforo, tareas, recordatorios y documentos.', properties: { client: CLIENT }, },
  {
    name: 'search_tasks',
    risk: 'read',
    description: 'Busca tareas de uno o todos los clientes. Devuelve como máximo `limit` (25 por defecto).',
    properties: {
      query: text('Texto a buscar en título, descripción, etiqueta o código (CPB-02)'),
      client: text('Cliente (nombre, siglas o id); vacío = todos'),
      status: STATUS,
      priority: PRIORITY,
      owner: text('Responsable'),
      due: oneOf(['overdue', 'today', 'next7', 'none', 'any'], 'overdue = vencidas, today = hoy, next7 = próximos 7 días, none = sin fecha'),
      include_done: bool('Incluir las completadas (por defecto no)'),
      limit: num('Máximo de resultados (1-50)')
    }
  },
  {
    name: 'get_task',
    risk: 'read',
    description: 'Detalle de una tarea: descripción, checklist, enlaces, archivos y comentarios.',
    properties: { task: text('Código (CPB-02), id o título'), client: text('Cliente, si el título puede repetirse') },
    required: ['task']
  },
  { name: 'get_calendar', risk: 'read', description: 'Tareas con fecha de vencimiento y recordatorios con fecha entre dos fechas. Por defecto, desde hoy y los próximos 30 días.', properties: { from: date('Inicio'), to: date('Fin') } },
  { name: 'list_activity', risk: 'read', description: 'Historial de actividad reciente (auditoría) de un cliente: quién cambió qué y cuándo.', properties: { client: CLIENT, limit: num('Máximo de entradas (1-30)') } },
  { name: 'list_documents', risk: 'read', description: 'Documentos y recursos (enlaces, archivos, Drive, Figma) de un cliente.', properties: { client: CLIENT, query: text('Texto a buscar') } },
  { name: 'list_apps', risk: 'read', description: 'Lista las apps propias (Pic Negre Hub, Ligrow Tasks…) con descripción y conexiones.' },
  {
    name: 'list_suppliers',
    risk: 'read',
    description: 'Catálogo de proveedores por categoría, con contacto, plazos, tarifas y las ventajas de distribuidor del usuario. La búsqueda ignora acentos y plurales y mira también productos, tarifas, notas, el catálogo leído de su web y pedidos anteriores (query «tarjetas» devuelve quien las vende).',
    properties: { query: text('Producto, servicio o proveedor a buscar (p. ej. tarjetas, cintas satinadas)'), category: text('Categoría (Impresión, Diseño…)') }
  },
  {
    name: 'sync_supplier_catalog',
    risk: 'write',
    description: 'Lee la web pública de un proveedor y actualiza su catálogo (productos, precios visibles y secciones). Solo funciona si la ficha tiene web. No lee precios que requieran login.',
    properties: { supplier: text('Nombre del proveedor') },
    required: ['supplier']
  },
  {
    name: 'list_orders',
    risk: 'read',
    description: 'Pedidos a proveedores con importe, estado de pago y de entrega y documentos adjuntos. Se pueden filtrar por año y trimestre natural (1.º = ene–mar, 2.º = abr–jun, 3.º = jul–sep, 4.º = oct–dic) según la fecha del pedido/factura; el resultado incluye un resumen por periodo.',
    properties: {
      year: num('Año (p. ej. 2026)'),
      quarter: num('Trimestre 1-4 (junto con year para un trimestre concreto)'),
      query: text('Texto a buscar en concepto, proveedor o referencia'),
      supplier: text('Proveedor'),
      client: text('Filtrar por cliente de Ligrow (los pedidos de material comprados para ese cliente); «sin asignar» para los que no tienen'),
      payment_status: PAY,
      delivery_status: DELIVERY
    }
  },

  // ---- Tareas (reversibles) ------------------------------------------------------------------------
  {
    name: 'create_task',
    risk: 'write',
    description: 'Crea una tarea en un cliente. Si no se indica cliente va al abierto en pantalla (o al primero). Empieza «Sin empezar» salvo que se indique otro estado.',
    properties: {
      title: text('Título'),
      client: CLIENT,
      description: text('Descripción'),
      due_date: date('Vacío = sin vencimiento'),
      priority: PRIORITY,
      status: STATUS,
      owner: text('Responsable (por defecto el del cliente)'),
      tag: text('Etiqueta (Web, SEO, Legal…)'),
      checklist: { type: 'array', items: { type: 'string' }, description: 'Elementos iniciales de la checklist' }
    },
    required: ['title']
  },
  {
    name: 'update_task',
    risk: 'write',
    description: 'Modifica una tarea: título, descripción, fecha (cadena vacía la quita), prioridad, estado, responsable o etiqueta. También sirve para moverla de columna o completarla (status = Listo).',
    properties: {
      task: text('Código (CPB-02), id o título'),
      client: text('Cliente, si el título puede repetirse'),
      title: text('Nuevo título'),
      description: text('Nueva descripción'),
      due_date: date('Cadena vacía para quitar la fecha'),
      priority: PRIORITY,
      status: STATUS,
      owner: text('Responsable'),
      tag: text('Etiqueta')
    },
    required: ['task']
  },
  { name: 'add_checklist_item', risk: 'write', description: 'Añade un elemento a la checklist de una tarea.', properties: { task: text('Tarea'), client: text('Cliente'), text: text('Texto del elemento') }, required: ['task', 'text'] },
  { name: 'toggle_checklist_item', risk: 'write', description: 'Marca o desmarca un elemento de la checklist de una tarea.', properties: { task: text('Tarea'), client: text('Cliente'), item: text('Texto (o parte) del elemento') }, required: ['task', 'item'] },
  { name: 'remove_checklist_item', risk: 'write', description: 'Quita un elemento de la checklist de una tarea (se puede deshacer).', properties: { task: text('Tarea'), client: text('Cliente'), item: text('Texto (o parte) del elemento') }, required: ['task', 'item'] },
  { name: 'add_task_link', risk: 'write', description: 'Añade un enlace (Drive, Figma, web…) a una tarea.', properties: { task: text('Tarea'), client: text('Cliente'), url: text('Enlace'), label: text('Nombre del enlace') }, required: ['task', 'url'] },
  { name: 'remove_task_link', risk: 'write', description: 'Quita un enlace de una tarea (se puede deshacer).', properties: { task: text('Tarea'), client: text('Cliente'), link: text('Nombre (o parte) del enlace') }, required: ['task', 'link'] },
  { name: 'add_task_comment', risk: 'write', description: 'Añade un comentario a una tarea con el nombre del usuario como autor.', properties: { task: text('Tarea'), client: text('Cliente'), text: text('Comentario') }, required: ['task', 'text'] },

  // ---- Clientes, recordatorios y documentos (reversibles) ----------------------------------------
  {
    name: 'create_client',
    risk: 'write',
    description: 'Crea un cliente nuevo (solo administradores).',
    properties: { name: text('Nombre'), description: text('Descripción o especialidad'), responsable: text('Responsable (por defecto el usuario)') },
    required: ['name']
  },
  {
    name: 'update_client',
    risk: 'write',
    description: 'Modifica un cliente: nombre, descripción, responsable o semáforo de estado (verde = activo, naranja = standby, rojo = inactivo).',
    properties: {
      client: CLIENT,
      name: text('Nuevo nombre'),
      description: text('Nueva descripción'),
      responsable: text('Responsable'),
      traffic_light: oneOf(['verde', 'naranja', 'rojo'], 'Semáforo de estado del cliente')
    }
  },
  {
    name: 'add_reminder',
    risk: 'write',
    description: 'Añade un recordatorio / tema pendiente a un cliente.',
    properties: { client: CLIENT, text: text('Título del recordatorio'), detail: text('Detalle'), due: text('Fecha (AAAA-MM-DD) o texto como «Viernes»') },
    required: ['text']
  },
  {
    name: 'update_reminder',
    risk: 'write',
    description: 'Cambia el título, el detalle o la fecha de un recordatorio.',
    properties: { client: CLIENT, reminder: text('Título (o parte) del recordatorio'), text: text('Nuevo título'), detail: text('Nuevo detalle'), due: text('Nueva fecha (cadena vacía para quitarla)') },
    required: ['reminder']
  },
  { name: 'toggle_reminder', risk: 'write', description: 'Marca o desmarca un recordatorio como resuelto.', properties: { client: CLIENT, reminder: text('Título (o parte) del recordatorio') }, required: ['reminder'] },
  {
    name: 'add_document',
    risk: 'write',
    description: 'Añade un recurso (enlace a Drive, Figma, web…) a la biblioteca de un cliente.',
    properties: { client: CLIENT, name: text('Nombre'), url: text('Enlace'), description: text('Descripción') },
    required: ['name', 'url']
  },

  // ---- Proveedores y pedidos (reversibles) -----------------------------------------------------------
  {
    name: 'create_order',
    risk: 'write',
    description: 'Registra un pedido a un proveedor (pestaña Proveedores › Pedidos).',
    properties: {
      supplier: text('Proveedor del catálogo (nombre)'),
      concept: text('Concepto o descripción del pedido'),
      amount: { type: 'number', description: 'Importe total en euros' },
      order_date: date('Por defecto hoy'),
      payment_status: PAY,
      delivery_status: DELIVERY,
      invoice_number: text('Nº de factura o referencia'),
      client: LCLIENT,
      notes: text('Notas (incluye aquí el desglose de base, IVA y tipo si lo conoces)'),
      attachment_refs: REFS
    },
    required: ['supplier', 'concept']
  },
  {
    name: 'update_order',
    risk: 'write',
    description: 'Modifica un pedido: concepto, importe, fecha, estado de pago, estado de entrega, referencia o notas.',
    properties: {
      order: text('Referencia, id o parte del concepto'),
      concept: text('Nuevo concepto'),
      amount: { type: 'number', description: 'Nuevo importe en euros' },
      order_date: date(),
      payment_status: PAY,
      delivery_status: DELIVERY,
      invoice_number: text('Nueva referencia'),
      client: LCLIENT,
      notes: text('Nuevas notas'),
      attachment_refs: REFS
    },
    required: ['order']
  },
  {
    name: 'read_order_document',
    risk: 'read',
    description: 'Te muestra un archivo adjunto de un pedido (imagen o PDF de la factura/albarán) para que lo leas tú. Úsalo para extraer datos de facturas ya guardadas.',
    properties: { order: text('Referencia, id o parte del concepto'), document: text('Nombre (o parte) del archivo; por defecto el primero') },
    required: ['order']
  },
  {
    name: 'set_order_product',
    risk: 'write',
    description: 'Guarda en un pedido el enlace a la página del producto en la web del proveedor y su vista previa (imagen y título), que se muestra en la fila del pedido. La herramienta puntúa las imágenes de la página (descarta logos y menús) y te devuelve la imagen elegida PARA QUE LA MIRES. Si no es una foto del producto (logo, icono, otro producto), elige otra de `candidates` y repite la llamada con image_url. Usa solo URLs reales que hayas encontrado.',
    properties: {
      order: text('Referencia, id o parte del concepto'),
      url: text('URL exacta de la página del producto (https://…)'),
      image_url: text('URL de la imagen a usar, normalmente una de las `candidates` de una llamada anterior (opcional: por defecto se elige la mejor)')
    },
    required: ['order', 'url']
  },
  {
    name: 'create_supplier',
    risk: 'write',
    description: 'Añade un proveedor a una categoría del catálogo.',
    properties: {
      category: text('Categoría existente (Impresión, Diseño…)'),
      name: text('Nombre'),
      type: text('Tipo (Imprenta digital, Estudio…)'),
      email: text('Email'),
      phone: text('Teléfono'),
      website: text('Web'),
      payment_terms: text('Forma de pago'),
      lead_time: text('Plazo de entrega'),
      notes: text('Nota destacada')
    },
    required: ['category', 'name']
  },
  {
    name: 'add_catalog_product',
    risk: 'write',
    description: 'Añade una ficha de producto al catálogo visual de un proveedor (como en una tienda online): nombre, foto, precio, precio de distribuidor, especificaciones y descripción. Úsala cuando el usuario te dé una captura, PDF, texto o enlace de un producto: lee tú los datos de lo que te envíe y pásalos aquí. Si el usuario adjunta una imagen del producto, pásala en attachment_refs y se guardará como foto. Con un enlace a la página del producto (url), la app lee la página y rellena lo que falte. No inventes datos: deja en blanco lo que no conste.',
    properties: {
      supplier: text('Nombre del proveedor (debe existir; si es nuevo créalo antes con create_supplier)'),
      name: text('Nombre del producto'),
      price: text('Precio tal como se muestra, con unidad: «3,50 € / rollo», «desde 12 €»'),
      distributor_price: text('Precio o descuento de distribuidor del usuario, si consta: «2,60 € / rollo», «-20 %»'),
      section: text('Familia o sección (Cintas, Rótulos…)'),
      description: text('Descripción breve'),
      specs: text('Especificaciones, una por línea con el formato «Ancho: 25 mm»'),
      url: text('Enlace a la página del producto en la web del proveedor'),
      image_url: text('Enlace directo a la foto del producto (opcional)'),
      attachment_refs: { type: 'array', items: { type: 'string' }, description: 'Adjuntos del mensaje (adjunto_1…) cuya primera imagen se usará como foto del producto' }
    },
    required: ['supplier']
  },
  {
    name: 'update_catalog_product',
    risk: 'write',
    description: 'Cambia datos de una ficha del catálogo de un proveedor (precio, precio de distribuidor, especificaciones, foto…). Solo se modifican los campos que indiques.',
    properties: {
      supplier: text('Nombre del proveedor'),
      product: text('Nombre del producto (o parte)'),
      name: text('Nuevo nombre'), price: text('Nuevo precio'), distributor_price: text('Nuevo precio de distribuidor'), section: text('Nueva sección'),
      description: text('Nueva descripción'), specs: text('Nuevas especificaciones (una por línea «Clave: valor»)'), url: text('Nuevo enlace'),
      image_url: text('Nueva foto (enlace)'),
      attachment_refs: { type: 'array', items: { type: 'string' }, description: 'Adjunto cuya primera imagen será la nueva foto' }
    },
    required: ['supplier', 'product']
  },
  { name: 'delete_catalog_product', risk: 'confirm', description: 'Elimina una ficha del catálogo de un proveedor.', properties: { supplier: text('Nombre del proveedor'), product: text('Nombre del producto (o parte)') }, required: ['supplier', 'product'] },
  { name: 'create_supplier_category', risk: 'write', description: 'Crea una categoría en el catálogo de proveedores.', properties: { name: text('Nombre') }, required: ['name'] },

  // ---- Facturación emitida (reversibles) ---------------------------------------------------------------
  { name: 'get_invoice_settings', risk: 'read', description: 'Datos del emisor (Ligrow) que salen en las facturas, serie, IVA por defecto, días de pago e IBAN. Indica qué datos obligatorios faltan.' },
  {
    name: 'update_invoice_settings',
    risk: 'write',
    description: 'Guarda los datos del emisor y los valores por defecto de la facturación.',
    properties: {
      company_name: text('Razón social o nombre y apellidos del emisor'),
      tax_id: text('NIF/CIF/DNI del emisor'),
      tax_id_label: text('Cómo se imprime el documento fiscal: NIF, DNI, CIF…'),
      address: text('Dirección'),
      postal_code: text('Código postal'),
      city: text('Población'),
      country: text('País (España por defecto)'),
      email: text('Email'),
      phone: text('Teléfono'),
      website: text('Web'),
      iban: text('IBAN para cobros'),
      bank_name: text('Banco (p. ej. BBVA)'),
      series: text('Serie de numeración; cadena vacía = numeración simple (106, 107…)'),
      start_number: num('Número mínimo desde el que numerar cuando no hay serie (p. ej. 106)'),
      invoice_language: oneOf(['ca', 'es'], 'Idioma de las facturas: ca (català) o es (castellano)'),
      default_vat_rate: { type: 'number', description: 'IVA por defecto en % (21)' },
      default_irpf_rate: { type: 'number', description: 'Retención de IRPF por defecto en % (0)' },
      payment_days: num('Días de pago por defecto (30)'),
      payment_method: text('Forma de pago por defecto'),
      footer_note: text('Texto al pie de las facturas')
    }
  },
  { name: 'list_customers', risk: 'read', description: 'Lista los clientes de facturación (personas o empresas a las que se factura) con sus datos fiscales.', properties: { query: text('Texto a buscar en nombre, NIF o población') } },
  {
    name: 'create_customer',
    risk: 'write',
    description: 'Crea un cliente de facturación. Necesita nombre completo o razón social, NIF/CIF/NIE y dirección completa: si el usuario no los ha dado, pídeselos antes.',
    properties: {
      name: text('Nombre completo o razón social'),
      tax_id: text('NIF/CIF/NIE'),
      address: text('Dirección (calle y número)'),
      postal_code: text('Código postal'),
      city: text('Población'),
      province: text('Provincia'),
      country: text('País (España por defecto)'),
      email: text('Email'),
      phone: text('Teléfono'),
      notes: text('Notas internas'),
      client: LCLIENT
    },
    required: ['name', 'tax_id', 'address', 'postal_code', 'city']
  },
  {
    name: 'update_customer',
    risk: 'write',
    description: 'Modifica los datos de un cliente de facturación.',
    properties: {
      customer: text('Nombre, NIF o id'),
      name: text('Nuevo nombre'),
      tax_id: text('NIF/CIF/NIE'),
      address: text('Dirección'),
      postal_code: text('Código postal'),
      city: text('Población'),
      province: text('Provincia'),
      country: text('País'),
      email: text('Email'),
      phone: text('Teléfono'),
      notes: text('Notas'),
      client: LCLIENT
    },
    required: ['customer']
  },
  {
    name: 'list_invoices',
    risk: 'read',
    description: 'Lista las facturas emitidas con su número, cliente, importes y estado. Devuelve además los totales (base, IVA, IRPF, total) y un resumen por trimestre. «Abonadas» = estado cobrada.',
    properties: { query: text('Texto a buscar en número, cliente o concepto'), customer: text('Cliente de facturación'), client: text('Cliente de Ligrow al que está asignada la factura; «sin asignar» para las que no tienen'), status: INVOICE_STATUS, year: num('Año (p. ej. 2026)'), quarter: num('Trimestre 1-4 (junto con year). Es el trimestre natural de la fecha de la factura: octubre-diciembre = 4'), from: date('Desde'), to: date('Hasta') }
  },
  { name: 'get_invoice', risk: 'read', description: 'Detalle completo de una factura: líneas, base, IVA, total, vencimiento y estado.', properties: { invoice: text('Número (F-2026-0001) o id') }, required: ['invoice'] },
  {
    name: 'create_invoice',
    risk: 'write',
    description: 'Crea y guarda una factura emitida. TODOS los cálculos (base, IVA, total) los hace la herramienta con precisión de céntimos. El número es correlativo y lo asigna ella. Falla si faltan datos del emisor o del cliente (te dice cuáles).',
    properties: {
      customer: text('Cliente de facturación (nombre, NIF o id) ya existente'),
      date: date('Fecha de la factura; por defecto hoy'),
      due_date: date('Vencimiento; por defecto fecha + días de pago de los ajustes'),
      amounts_include_vat: bool('true si los precios/totales que da el usuario YA incluyen IVA; false si son sin IVA. Obligatorio: decídelo (si no está claro, asume true y dilo).'),
      vat_rate: { type: 'number', description: 'Tipo de IVA general en % (por defecto el de los ajustes, 21)' },
      irpf_rate: { type: 'number', description: 'Retención de IRPF en % (0 por defecto)' },
      lines: LINES,
      payment_method: text('Forma de pago (por defecto la de los ajustes)'),
      reference: text('Referencia o nº de pedido del cliente'),
      notes: text('Observaciones que salen en la factura'),
      client: LCLIENT,
      attachment_refs: INV_REFS,
      status: oneOf(['borrador', 'emitida', 'cobrada'], 'Estado inicial (emitida por defecto)'),
      number: text('SOLO para registrar una factura ya emitida fuera de la app con su número original (p. ej. 104). Debe ser único. Normalmente se omite: el número se asigna solo.')
    },
    required: ['customer', 'amounts_include_vat', 'lines']
  },
  {
    name: 'update_invoice',
    risk: 'write',
    description: 'Modifica una factura existente: cliente, fechas, líneas (se sustituyen todas), IVA, forma de pago, notas o estado (cobrada, anulada…). El número no se puede cambiar. Los importes se recalculan.',
    properties: {
      invoice: text('Número (F-2026-0001) o id'),
      customer: text('Cambiar el cliente facturado'),
      date: date('Nueva fecha'),
      due_date: date('Nuevo vencimiento'),
      amounts_include_vat: bool('Necesario si cambias las líneas: ¿los importes ya incluyen IVA?'),
      vat_rate: { type: 'number', description: 'Tipo de IVA general en %' },
      irpf_rate: { type: 'number', description: 'Retención de IRPF en %' },
      lines: LINES,
      payment_method: text('Forma de pago'),
      reference: text('Referencia del cliente'),
      notes: text('Observaciones'),
      client: LCLIENT,
      attachment_refs: INV_REFS,
      status: INVOICE_STATUS,
      paid_date: date('Fecha de cobro (al marcarla como cobrada; por defecto hoy)')
    },
    required: ['invoice']
  },
  {
    name: 'client_overview',
    risk: 'read',
    description: 'Resumen por cliente de Ligrow: cuánto se le ha facturado (base, total, cobrado, pendiente) y cuánto se ha comprado en material para él (pedidos a proveedores), con el margen aproximado. Sin `client` devuelve todos los clientes, más lo que está sin asignar. Admite año y trimestre.',
    properties: { client: text('Cliente de Ligrow (nombre); vacío para todos'), year: num('Año'), quarter: num('Trimestre 1-4 (con year)') }
  },
  { name: 'open_invoice', risk: 'read', description: 'Abre la factura en pantalla con su vista previa, desde donde el usuario puede imprimirla o guardarla como PDF.', properties: { invoice: text('Número o id') }, required: ['invoice'] },

  // ---- Navegación y vista (no cambian datos) -----------------------------------------------------------
  {
    name: 'navigate_to',
    risk: 'read',
    description: 'Lleva al usuario a otra pantalla (no cambia datos). Para un cliente o una tarea concretos indica su nombre.',
    properties: {
      screen: oneOf(['dashboard', 'kanban_global', 'projects', 'calendar', 'client', 'suppliers', 'orders', 'invoices', 'customers', 'app', 'settings'], 'Pantalla'),
      client: text('Cliente a abrir (para screen = client)'),
      view: oneOf(['resumen', 'kanban', 'actividad'], 'Pestaña del cliente'),
      task: text('Abrir el detalle de esta tarea'),
      app: text('App a abrir (para screen = app)')
    }
  },
  { name: 'set_kanban_filter', risk: 'read', description: 'Filtra el Kanban por responsable («todos» quita el filtro). No cambia datos.', properties: { owner: text('Responsable o «todos»') }, required: ['owner'] },

  // ---- Borrados (siempre con confirmación) ------------------------------------------------------------
  { name: 'delete_task', risk: 'confirm', description: 'Elimina una tarea. No se puede deshacer.', properties: { task: text('Código, id o título'), client: text('Cliente') }, required: ['task'] },
  { name: 'delete_client', risk: 'confirm', description: 'Elimina un cliente con todas sus tareas, recordatorios y documentos. No se puede deshacer.', properties: { client: text('Nombre, siglas o id') }, required: ['client'] },
  { name: 'delete_reminder', risk: 'confirm', description: 'Elimina un recordatorio. No se puede deshacer.', properties: { client: CLIENT, reminder: text('Título (o parte) del recordatorio') }, required: ['reminder'] },
  { name: 'delete_document', risk: 'confirm', description: 'Elimina un recurso de la biblioteca de un cliente. No se puede deshacer.', properties: { client: CLIENT, document: text('Nombre (o parte) del recurso') }, required: ['document'] },
  { name: 'delete_order', risk: 'confirm', description: 'Elimina un pedido a proveedor con sus documentos adjuntos. No se puede deshacer.', properties: { order: text('Referencia, id o parte del concepto') }, required: ['order'] },
  { name: 'delete_invoice', risk: 'confirm', description: 'Elimina una factura. No se puede deshacer y deja un hueco en la numeración: para descartar una emitida es mejor anularla con update_invoice (status = anulada).', properties: { invoice: text('Número o id') }, required: ['invoice'] },
  { name: 'delete_customer', risk: 'confirm', description: 'Elimina un cliente de facturación (sus facturas se conservan). No se puede deshacer.', properties: { customer: text('Nombre, NIF o id') }, required: ['customer'] },
  { name: 'delete_supplier', risk: 'confirm', description: 'Elimina un proveedor del catálogo. No se puede deshacer.', properties: { supplier: text('Nombre del proveedor') }, required: ['supplier'] },

  // ---- Deshacer --------------------------------------------------------------------------------------------
  {
    name: 'undo_last_actions',
    risk: 'write',
    description: 'Deshace las últimas acciones reversibles que hizo el asistente en esta conversación (la más reciente primero). Las que no son reversibles se indican.',
    properties: { count: num('Cuántas deshacer (1 por defecto, máximo 10)') }
  }
];

const toSchema = (def) => ({
  type: 'object',
  properties: def.properties || {},
  ...(def.required && def.required.length ? { required: def.required } : {})
});

const assistantTools = defs.map((def) => ({ name: def.name, description: def.description, input_schema: toSchema(def) }));
const toolRisk = Object.fromEntries(defs.map((def) => [def.name, def.risk]));

module.exports = { assistantTools, toolRisk };
