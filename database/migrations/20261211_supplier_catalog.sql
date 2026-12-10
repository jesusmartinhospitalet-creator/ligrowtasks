-- Catálogo sincronizado desde la web de cada proveedor + alta de Dortex.
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query → Run. Es idempotente (se puede repetir).

begin;

-- 1. Estado de la sincronización en cada proveedor
alter table suppliers add column if not exists catalog_synced_at timestamptz;
alter table suppliers add column if not exists catalog_status text not null default '';

-- 2. Productos y secciones leídos de la web del proveedor
create table if not exists supplier_catalog_items (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references suppliers(id) on delete cascade,
  kind text not null default 'product' check (kind in ('product', 'section')),
  name text not null check (char_length(name) <= 300),
  url text not null default '',
  image text not null default '',
  price numeric(12, 2),
  price_text text not null default '',
  section text not null default '',
  position integer not null default 0,
  synced_at timestamptz not null default now()
);

create index if not exists supplier_catalog_items_supplier_idx
  on supplier_catalog_items (supplier_id, kind, position);

alter table supplier_catalog_items enable row level security;

-- 3. Dortex (cintas satinadas). Si ya existe no se toca; la web y los datos de contacto se rellenan en la ficha.
insert into supplier_categories (id, name, icon, position)
select gen_random_uuid(), 'Materiales y packaging', '🎀',
       coalesce((select max(position) from supplier_categories), 0) + 1
where not exists (select 1 from supplier_categories where lower(name) = 'materiales y packaging');

insert into suppliers (id, category_id, name, supplier_type, product_list, position)
select gen_random_uuid(),
       (select id from supplier_categories where lower(name) = 'materiales y packaging' limit 1),
       'Dortex', 'Cintas y mercería', 'Cintas satinadas',
       coalesce((select max(s.position) from suppliers s
                  join supplier_categories c on c.id = s.category_id
                 where lower(c.name) = 'materiales y packaging'), 0) + 1
where not exists (select 1 from suppliers where lower(name) = 'dortex');

commit;

-- Recarga la caché del esquema de la API de Supabase para que vea las columnas y la tabla nuevas.
notify pgrst, 'reload schema';
