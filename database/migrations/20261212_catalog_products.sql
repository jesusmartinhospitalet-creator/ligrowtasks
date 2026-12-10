-- Catálogo visual de productos por proveedor: fichas manuales (con foto, especificaciones y precio de distribuidor)
-- además de los productos leídos de la web. Ejecutar en Supabase → SQL Editor → Run. Es idempotente.
-- Requiere haber ejecutado antes 20261211_supplier_catalog.sql.

begin;

alter table supplier_catalog_items add column if not exists source text not null default 'web';
alter table supplier_catalog_items add column if not exists description text not null default '';
alter table supplier_catalog_items add column if not exists specs text not null default '';
alter table supplier_catalog_items add column if not exists dist_price_text text not null default '';
alter table supplier_catalog_items add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'supplier_catalog_items_source_check') then
    alter table supplier_catalog_items add constraint supplier_catalog_items_source_check check (source in ('web', 'manual'));
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
