-- Migración COMPLETA de facturación emitida (idempotente: se puede ejecutar las veces que haga falta).
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query → Run
--
-- Crea (solo si faltan) invoice_settings, invoice_customers, invoices e invoice_files (archivos adjuntos de cada
-- factura: PDF original, justificante de cobro…). Si ya ejecutaste 20261124_invoicing.sql, esto solo añade lo que falta.
-- Las tablas las usa SOLO el servidor (clave de servicio); RLS activado sin políticas para que la clave pública no pueda tocarlas.

begin;

create table if not exists invoice_settings (
  id text primary key default 'default' check (id = 'default'),
  company_name text not null default '',
  tax_id text not null default '',
  tax_id_label text not null default 'NIF',
  address text not null default '',
  postal_code text not null default '',
  city text not null default '',
  country text not null default 'España',
  email text not null default '',
  phone text not null default '',
  website text not null default '',
  iban text not null default '',
  bank_name text not null default '',
  series text not null default '',
  start_number integer not null default 1 check (start_number >= 1),
  default_vat_rate numeric(5,2) not null default 21 check (default_vat_rate between 0 and 100),
  default_irpf_rate numeric(5,2) not null default 0 check (default_irpf_rate between 0 and 60),
  payment_days integer not null default 30 check (payment_days between 0 and 365),
  payment_method text not null default 'Transferencia bancaria',
  footer_note text not null default '',
  invoice_language text not null default 'ca' check (invoice_language in ('ca', 'es')),
  updated_at timestamptz not null default now()
);
-- Por si la tabla se creó con una versión anterior sin alguna columna:
alter table invoice_settings add column if not exists tax_id_label text not null default 'NIF';
alter table invoice_settings add column if not exists bank_name text not null default '';
alter table invoice_settings add column if not exists start_number integer not null default 1;
alter table invoice_settings add column if not exists invoice_language text not null default 'ca';

create table if not exists invoice_customers (
  id text primary key check (char_length(id) between 1 and 60),
  name text not null check (char_length(name) between 1 and 200),
  tax_id text not null default '',
  address text not null default '',
  postal_code text not null default '',
  city text not null default '',
  province text not null default '',
  country text not null default 'España',
  email text not null default '',
  phone text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invoice_customers_tax_id_idx on invoice_customers (lower(tax_id));
create index if not exists invoice_customers_name_idx on invoice_customers (lower(name));

create table if not exists invoices (
  id text primary key check (char_length(id) between 1 and 60),
  number text not null check (char_length(number) between 1 and 40),
  series text not null default '',
  status text not null default 'emitida' check (status in ('borrador', 'emitida', 'cobrada', 'anulada')),
  issue_date date not null,
  due_date date,
  paid_date date,
  customer_id text references invoice_customers(id) on delete set null,
  customer jsonb not null,
  issuer jsonb not null,
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) > 0),
  vat_rate numeric(5,2) not null default 21 check (vat_rate between 0 and 100),
  irpf_rate numeric(5,2) not null default 0 check (irpf_rate between 0 and 60),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  vat_breakdown jsonb not null default '[]'::jsonb,
  vat_total numeric(12,2) not null default 0,
  irpf numeric(12,2) not null default 0,
  total numeric(12,2) not null,
  payment_method text not null default '',
  iban text not null default '',
  bank_name text not null default '',
  reference text not null default '',
  notes text not null default '',
  footer_note text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_number_unique unique (number)
);
create index if not exists invoices_issue_date_idx on invoices (issue_date desc, number desc);
create index if not exists invoices_status_idx on invoices (status);
create index if not exists invoices_customer_idx on invoices (customer_id);

-- Archivos adjuntos de cada factura (se borran junto con la factura).
create table if not exists invoice_files (
  id text primary key check (char_length(id) between 1 and 60),
  invoice_id text not null references invoices(id) on delete cascade,
  kind text not null default 'otro' check (kind in ('factura', 'justificante', 'otro')),
  name text not null check (char_length(name) between 1 and 200),
  mime text not null,
  size integer not null default 0,
  data text not null,                               -- contenido en base64 (data URL)
  created_at timestamptz not null default now()
);
create index if not exists invoice_files_invoice_idx on invoice_files (invoice_id);

-- Cliente de Ligrow (proyecto de la barra lateral) al que se asigna cada factura, cada cliente de facturación
-- y cada pedido a proveedor (compras de materiales para ese cliente). Vacío = sin asignar.
alter table invoices add column if not exists project_id text not null default '';
alter table invoice_customers add column if not exists project_id text not null default '';
create index if not exists invoices_project_idx on invoices (project_id);
do $$ begin
  if to_regclass('public.supplier_orders') is not null then
    alter table supplier_orders add column if not exists client_id text not null default '';
    create index if not exists supplier_orders_client_idx on supplier_orders (client_id);
  end if;
end $$;

alter table invoice_settings enable row level security;
alter table invoice_customers enable row level security;
alter table invoices enable row level security;
alter table invoice_files enable row level security;

commit;

-- Hace que la API de Supabase vea las tablas nuevas al instante (evita «could not find the table … in the schema cache»).
notify pgrst, 'reload schema';
