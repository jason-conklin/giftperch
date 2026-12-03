-- Keep catalog activation small and atomic, and make historical snapshot
-- cleanup use an import-leading index instead of repeatedly scanning the
-- complete product table.

create index affiliate_products_import_batch_cleanup_idx
on public.affiliate_products(import_batch_id, id);

alter table public.affiliate_catalog_refresh_attempts
  drop constraint affiliate_catalog_refresh_attempts_status_check,
  add constraint affiliate_catalog_refresh_attempts_status_check
    check (status in ('running', 'succeeded', 'succeeded_with_warnings', 'failed'));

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

  select
    count(*),
    count(*) filter (where prepared_at is not null)
  into staged_count, prepared_count
  from public.affiliate_product_staging
  where import_id = p_import_id;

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

  -- An active import's valid_count is the atomically activated catalog count.
  -- Reading it avoids recounting the product view as historical snapshots grow.
  select imports.valid_count into active_count
  from public.affiliate_product_imports imports
  where imports.provider = current_import.provider
    and imports.advertiser_id = current_import.advertiser_id
    and imports.locale = current_import.locale
    and imports.catalog_active = true;
  active_count := coalesce(active_count, 0);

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

revoke execute on function public.activate_prepared_affiliate_product_import(uuid)
from public, anon, authenticated;
grant execute on function public.activate_prepared_affiliate_product_import(uuid)
to service_role;

create or replace function public.cleanup_abandoned_affiliate_product_import_chunk(
  p_import_id uuid,
  p_batch_size integer default 250
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  deleted_staging integer;
  deleted_products integer;
begin
  if p_batch_size < 1 or p_batch_size > 1000 then
    raise exception 'Abandoned import cleanup batch size must be between 1 and 1000';
  end if;
  if not exists (
    select 1 from public.affiliate_product_imports
    where id = p_import_id
      and status = 'failed'
      and catalog_active = false
  ) then
    raise exception 'Only inactive failed imports can be cleaned up';
  end if;

  with rows_to_delete as (
    select ctid
    from public.affiliate_product_staging
    where import_id = p_import_id
    limit p_batch_size
  ), deleted_rows as (
    delete from public.affiliate_product_staging
    where ctid in (select ctid from rows_to_delete)
    returning external_product_id
  )
  select count(*) into deleted_staging from deleted_rows;

  with rows_to_delete as (
    select id
    from public.affiliate_products
    where import_batch_id = p_import_id
    order by id
    limit p_batch_size
  ), deleted_rows as (
    delete from public.affiliate_products
    where id in (select id from rows_to_delete)
    returning id
  )
  select count(*) into deleted_products from deleted_rows;

  return deleted_staging + deleted_products;
end;
$$;

revoke execute on function public.cleanup_abandoned_affiliate_product_import_chunk(uuid, integer)
from public, anon, authenticated;
grant execute on function public.cleanup_abandoned_affiliate_product_import_chunk(uuid, integer)
to service_role;

alter table public.affiliate_product_facets
  drop constraint if exists affiliate_product_facets_facet_check;

alter table public.affiliate_product_facets
  add constraint affiliate_product_facets_facet_check
  check (
    facet in (
      'personalized', 'engraved', 'photo_gift', 'drinkware', 'kitchen_tool',
      'home_decor', 'bedding', 'necklace', 'bracelet', 'ring', 'earrings',
      'preserved_rose', 'bouquet', 'romantic', 'pet_grooming', 'fishing',
      'reel', 'rod', 'tackle', 'camping', 'gardening', 'reading', 'music',
      'gaming', 'tech_accessory', 'apparel', 'baby', 'anniversary',
      'valentines', 'wedding', 'mothers_day', 'memorial', 'cycling',
      'model_building', 'display_accessory', 'makeup', 'skincare',
      'eye_makeup', 'lip_makeup', 'brow_makeup', 'beauty_tool',
      'beauty_gift_set', 'beauty_organizer', 'coffee', 'espresso',
      'coffee_grinder', 'coffee_accessory', 'kitchen_appliance', 'baking',
      'novelty_apparel', 'humor', 'occupation', 'religious', 'patriotic',
      'political', 'hunting', 'outdoor_apparel', 'waders', 'heated_clothing',
      'footwear', 'diy', 'woodworking', 'power_tool', 'tool_accessory',
      'replacement_part'
    )
  );

do $$
declare
  function_definition text;
  original_marker text := '(''baking'')';
  expanded_marker text := '(''baking''), (''novelty_apparel''), (''humor''),
    (''occupation''), (''religious''), (''patriotic''), (''political''),
    (''hunting''), (''outdoor_apparel''), (''waders''), (''heated_clothing''),
    (''footwear''), (''diy''), (''woodworking''), (''power_tool''),
    (''tool_accessory''), (''replacement_part'')';
begin
  select pg_get_functiondef(p.oid)
  into function_definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'search_awin_catalog_candidates_by_facets'
    and pg_get_function_identity_arguments(p.oid) =
      'p_advertiser_ids text[], p_currency text, p_budget_min numeric, p_budget_max numeric, p_facets text[], p_selection_seed text, p_per_advertiser_limit integer, p_total_limit integer';

  if function_definition is null
    or position(original_marker in function_definition) = 0 then
    raise exception 'Awin facet retrieval allowlist marker is missing';
  end if;
  execute replace(function_definition, original_marker, expanded_marker);
end;
$$;

do $$
declare
  function_definition text;
  original_marker text := '''coffee_accessory'', ''kitchen_appliance'', ''baking''';
  expanded_marker text := '''coffee_accessory'', ''kitchen_appliance'', ''baking'',
      ''novelty_apparel'', ''humor'', ''occupation'', ''religious'', ''patriotic'',
      ''political'', ''hunting'', ''outdoor_apparel'', ''waders'', ''heated_clothing'',
      ''footwear'', ''diy'', ''woodworking'', ''power_tool'', ''tool_accessory'',
      ''replacement_part''';
begin
  select pg_get_functiondef(p.oid)
  into function_definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'replace_affiliate_product_classification'
    and pg_get_function_identity_arguments(p.oid) =
      'p_product_id uuid, p_source_category text, p_primary_category text, p_classification_version integer, p_confidence text, p_evidence jsonb, p_facets text[]';

  if function_definition is null
    or position(original_marker in function_definition) = 0 then
    raise exception 'Awin classification facet allowlist marker is missing';
  end if;
  execute replace(function_definition, original_marker, expanded_marker);
end;
$$;
