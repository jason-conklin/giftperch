-- Keep the default 80% catalog-retention guard while allowing an explicitly
-- audited merchant to use a narrower, recorded threshold for legitimate feed
-- contractions. The ratio is captured on each import and cannot be changed
-- after staging begins.

alter table public.affiliate_product_imports
  add column minimum_retention_ratio numeric not null default 0.8,
  add constraint affiliate_product_imports_retention_ratio_check
    check (minimum_retention_ratio between 0.5 and 1.0);

create or replace function public.activate_prepared_affiliate_product_import(
  p_import_id uuid
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  current_import public.affiliate_product_imports%rowtype;
  staged_count integer;
  prepared_count integer;
  active_count integer;
  required_count integer;
begin
  select * into current_import
  from public.affiliate_product_imports
  where id = p_import_id
  for update;

  if not found then
    raise exception 'Affiliate product import not found';
  end if;
  if current_import.status <> 'preparing' then
    raise exception 'Affiliate product import is not ready for activation';
  end if;

  select count(*) into staged_count
  from public.affiliate_product_staging
  where import_id = p_import_id;
  select count(*) into prepared_count
  from public.affiliate_product_staging
  where import_id = p_import_id
    and prepared_at is not null;

  if staged_count = 0 or staged_count <> current_import.valid_count
    or prepared_count <> staged_count then
    raise exception 'Affiliate product import has not prepared every validated row';
  end if;

  if exists (
    select 1
    from public.affiliate_product_staging
    where import_id = p_import_id
      and (provider <> current_import.provider
        or advertiser_id <> current_import.advertiser_id
        or locale <> current_import.locale)
  ) then
    raise exception 'Staged products do not match the import scope';
  end if;

  select count(*) into active_count
  from public.affiliate_catalog_products products
  where provider = current_import.provider
    and advertiser_id = current_import.advertiser_id
    and locale = current_import.locale;

  required_count := greatest(
    current_import.minimum_valid_count,
    ceiling(active_count::numeric * current_import.minimum_retention_ratio)::integer
  );
  if staged_count < required_count then
    raise exception 'Staged product count % is below required count %',
      staged_count, required_count;
  end if;

  update public.affiliate_product_imports
  set catalog_active = false
  where provider = current_import.provider
    and advertiser_id = current_import.advertiser_id
    and locale = current_import.locale
    and catalog_active = true;

  update public.affiliate_product_imports
  set status = 'completed', catalog_active = true,
    completed_at = timezone('utc', now()), error_message = null
  where id = p_import_id;

  return staged_count;
end;
$$;
