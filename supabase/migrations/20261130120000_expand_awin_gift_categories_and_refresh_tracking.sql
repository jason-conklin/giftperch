-- Adds focused beauty, coffee, and kitchen retrieval facets and records the
-- provenance of automated catalog observations without claiming that Awin
-- supplied a merchant freshness timestamp.

alter table public.affiliate_product_imports
  add column feed_observed_at timestamptz,
  add column feed_fingerprint text,
  add column feed_format text,
  add constraint affiliate_product_imports_feed_fingerprint_check
    check (feed_fingerprint is null or feed_fingerprint ~ '^[a-f0-9]{64}$'),
  add constraint affiliate_product_imports_feed_format_check
    check (feed_format is null or feed_format in ('enhanced-jsonl', 'legacy-csv-gzip'));

drop index if exists public.affiliate_product_imports_one_staging_feed;
create unique index affiliate_product_imports_one_active_feed
on public.affiliate_product_imports(provider, advertiser_id, locale)
where status in ('staging', 'preparing');

create table public.affiliate_catalog_refresh_attempts (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'awin' check (provider = 'awin'),
  advertiser_id text not null,
  locale text not null,
  status text not null check (status in ('running', 'succeeded', 'failed')),
  trigger_source text not null check (trigger_source in ('schedule', 'manual', 'local')),
  feed_observed_at timestamptz,
  feed_fingerprint text,
  feed_format text,
  import_id uuid references public.affiliate_product_imports(id),
  record_count integer check (record_count is null or record_count >= 0),
  valid_count integer check (valid_count is null or valid_count >= 0),
  activated_count integer check (activated_count is null or activated_count >= 0),
  diagnostic text,
  started_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz,
  check (feed_fingerprint is null or feed_fingerprint ~ '^[a-f0-9]{64}$'),
  check (feed_format is null or feed_format in ('enhanced-jsonl', 'legacy-csv-gzip')),
  check (diagnostic is null or char_length(diagnostic) <= 1000)
);

create index affiliate_catalog_refresh_attempts_scope_started_idx
on public.affiliate_catalog_refresh_attempts(advertiser_id, locale, started_at desc);

alter table public.affiliate_catalog_refresh_attempts enable row level security;
revoke all on public.affiliate_catalog_refresh_attempts from public, anon, authenticated;
grant select, insert, update on public.affiliate_catalog_refresh_attempts to service_role;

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
      'coffee_grinder', 'coffee_accessory', 'kitchen_appliance', 'baking'
    )
  );

create or replace function public.replace_affiliate_product_classification(
  p_product_id uuid,
  p_source_category text,
  p_primary_category text,
  p_classification_version integer,
  p_confidence text,
  p_evidence jsonb,
  p_facets text[]
)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if p_primary_category not in (
    'personalized_gifts', 'home_kitchen', 'jewelry_accessories',
    'flowers_romantic', 'pets', 'sports_outdoors',
    'hobbies_entertainment', 'tech_gadgets', 'beauty_wellness',
    'clothing_accessories', 'kids_baby', 'other'
  ) then
    raise exception 'Invalid affiliate product primary category';
  end if;
  if p_classification_version <= 0 then
    raise exception 'Classification version must be positive';
  end if;
  if p_confidence not in ('high', 'medium', 'low') then
    raise exception 'Invalid affiliate product classification confidence';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_facets, '{}'::text[])) as value
    where value not in (
      'personalized', 'engraved', 'photo_gift', 'drinkware', 'kitchen_tool',
      'home_decor', 'bedding', 'necklace', 'bracelet', 'ring', 'earrings',
      'preserved_rose', 'bouquet', 'romantic', 'pet_grooming', 'fishing',
      'reel', 'rod', 'tackle', 'camping', 'gardening', 'reading', 'music',
      'gaming', 'tech_accessory', 'apparel', 'baby', 'anniversary',
      'valentines', 'wedding', 'mothers_day', 'memorial', 'cycling',
      'model_building', 'display_accessory', 'makeup', 'skincare',
      'eye_makeup', 'lip_makeup', 'brow_makeup', 'beauty_tool',
      'beauty_gift_set', 'beauty_organizer', 'coffee', 'espresso',
      'coffee_grinder', 'coffee_accessory', 'kitchen_appliance', 'baking'
    )
  ) then
    raise exception 'Invalid affiliate product classification facet';
  end if;

  update public.affiliate_products
  set source_category = p_source_category,
      classification_primary_category = p_primary_category,
      classification_version = p_classification_version,
      classification_confidence = p_confidence,
      classification_evidence = coalesce(p_evidence, '[]'::jsonb),
      updated_at = timezone('utc', now())
  where id = p_product_id;
  if not found then raise exception 'Affiliate product not found'; end if;

  delete from public.affiliate_product_facets where product_id = p_product_id;
  insert into public.affiliate_product_facets (
    product_id, facet, classification_version, advertiser_id,
    catalog_retrieval_bucket, catalog_retrieval_rank
  )
  select products.id, facet, p_classification_version, products.advertiser_id,
         products.catalog_retrieval_bucket, products.catalog_retrieval_rank
  from public.affiliate_products products
  cross join lateral unnest(coalesce(p_facets, '{}'::text[])) as facet
  where products.id = p_product_id
  on conflict (product_id, facet) do update set
    classification_version = excluded.classification_version,
    advertiser_id = excluded.advertiser_id,
    catalog_retrieval_bucket = excluded.catalog_retrieval_bucket,
    catalog_retrieval_rank = excluded.catalog_retrieval_rank;
end;
$$;

revoke execute on function public.replace_affiliate_product_classification(
  uuid, text, text, integer, text, jsonb, text[]
) from public, anon, authenticated;
grant execute on function public.replace_affiliate_product_classification(
  uuid, text, text, integer, text, jsonb, text[]
) to service_role;

-- Preserve the deployed, bounded retrieval function and extend only its
-- internal allowlist. This avoids duplicating its security and limit logic.
do $$
declare
  function_definition text;
  original_marker text := '(''display_accessory'')';
  expanded_marker text := '(''display_accessory''), (''makeup''), (''skincare''),
    (''eye_makeup''), (''lip_makeup''), (''brow_makeup''), (''beauty_tool''),
    (''beauty_gift_set''), (''beauty_organizer''), (''coffee''), (''espresso''),
    (''coffee_grinder''), (''coffee_accessory''), (''kitchen_appliance''), (''baking'')';
begin
  select pg_get_functiondef(p.oid)
  into function_definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'search_awin_catalog_candidates_by_facets'
    and pg_get_function_identity_arguments(p.oid) =
      'p_advertiser_ids text[], p_currency text, p_budget_min numeric, p_budget_max numeric, p_facets text[], p_selection_seed text, p_per_advertiser_limit integer, p_total_limit integer';

  if function_definition is null then
    raise exception 'Bounded Awin facet retrieval function is missing';
  end if;
  if position(original_marker in function_definition) = 0 then
    raise exception 'Awin facet retrieval allowlist marker is missing';
  end if;
  execute replace(function_definition, original_marker, expanded_marker);
end;
$$;
