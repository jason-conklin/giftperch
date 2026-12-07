-- Shareable gift profiles
--
-- Adds explicit sharing consent, strong server-generated share tokens, a
-- stable import lineage for duplicate prevention, and authenticated RPCs for
-- sharing controls and imports.
--
-- Safe to run more than once and non-destructive:
--   * every column/index/constraint is created only when missing (several of
--     these already exist in production but were never captured in a
--     migration, so they are re-declared here to keep fresh environments in
--     sync);
--   * no rows are deleted; existing share tokens are left in place but are
--     inert until their owner explicitly turns sharing on, at which point a
--     new strong token is issued.

-- 1. Columns -----------------------------------------------------------------

alter table public.recipient_profiles
  add column if not exists is_self boolean not null default false,
  add column if not exists self_slug text,
  add column if not exists avatar_icon text,
  add column if not exists self_share_enabled boolean not null default false,
  add column if not exists self_share_updated_at timestamptz,
  add column if not exists imported_from_profile_id uuid,
  add column if not exists imported_at timestamptz;

comment on column public.recipient_profiles.self_share_enabled is
  'True only after the owner of an is_self profile explicitly turns sharing on. Public lookups require this flag.';
comment on column public.recipient_profiles.self_slug is
  'Opaque public share token for an is_self profile. Issued and rotated only by share RPCs.';
comment on column public.recipient_profiles.imported_from_profile_id is
  'Source is_self profile this recipient was imported from. Used only for duplicate prevention; the recipient is an independent copy.';

-- 2. Constraints and indexes -------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'recipient_profiles_imported_from_profile_id_fkey'
      and conrelid = 'public.recipient_profiles'::regclass
  ) then
    alter table public.recipient_profiles
      add constraint recipient_profiles_imported_from_profile_id_fkey
      foreign key (imported_from_profile_id)
      references public.recipient_profiles(id)
      on delete set null;
  end if;
end $$;

-- Already present in production as a unique constraint with this name.
create unique index if not exists recipient_profiles_self_slug_key
  on public.recipient_profiles (self_slug);

-- Already present in production.
create unique index if not exists recipient_profiles_self_unique
  on public.recipient_profiles (user_id)
  where (is_self is true);

-- One imported copy of a given source profile per importer. Deleting the copy
-- frees the slot, so the profile can be imported again later.
create unique index if not exists recipient_profiles_user_import_source_unique
  on public.recipient_profiles (user_id, imported_from_profile_id)
  where (imported_from_profile_id is not null);

-- 3. Guard columns that only RPCs may change ------------------------------------
--
-- The owner-wide RLS policy lets clients update any column on their own rows.
-- Sharing state and import lineage must only change through the RPCs below
-- (which run as the function owner), so direct anon/authenticated writes to
-- these columns are ignored rather than rejected. Ignoring keeps older client
-- bundles that still send self_slug on save working during rollout.

create or replace function public.guard_recipient_profile_share_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.self_slug := null;
    new.self_share_enabled := false;
    new.self_share_updated_at := null;
    new.imported_from_profile_id := null;
    new.imported_at := null;
  else
    new.self_slug := old.self_slug;
    new.self_share_enabled := old.self_share_enabled;
    new.self_share_updated_at := old.self_share_updated_at;
    new.imported_from_profile_id := old.imported_from_profile_id;
    new.imported_at := old.imported_at;
    -- A profile that stops being the owner's self profile stops being shared.
    if new.is_self is distinct from true and old.is_self is true then
      new.self_slug := null;
      new.self_share_enabled := false;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists guard_recipient_profile_share_columns on public.recipient_profiles;
create trigger guard_recipient_profile_share_columns
  before insert or update on public.recipient_profiles
  for each row execute function public.guard_recipient_profile_share_columns();

-- 4. Token generation --------------------------------------------------------

-- 24 random bytes -> 32 URL-safe characters (192 bits).
create or replace function public.generate_gift_profile_share_token()
returns text
language sql
volatile
set search_path = public, extensions
as $$
  select translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
$$;

revoke all on function public.generate_gift_profile_share_token() from public, anon, authenticated;

-- 5. Sharing controls (owner only) -------------------------------------------

-- Turns sharing on or off for the caller's own gift profile.
-- Turning sharing on always issues a fresh token, so a link that was revoked
-- (or a legacy weak token) is never reactivated. Turning it on while already
-- on keeps the current link. Turning it off revokes the token.
create or replace function public.set_gift_profile_sharing(p_enabled boolean)
returns table (share_token text, share_enabled boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.recipient_profiles%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_profile
  from public.recipient_profiles
  where user_id = v_uid and is_self is true
  for update;

  if not found then
    raise exception 'gift_profile_missing' using errcode = 'P0002';
  end if;

  if p_enabled then
    if v_profile.self_share_enabled is true and v_profile.self_slug is not null then
      return query select v_profile.self_slug, true;
      return;
    end if;

    update public.recipient_profiles
    set self_slug = public.generate_gift_profile_share_token(),
        self_share_enabled = true,
        self_share_updated_at = now()
    where id = v_profile.id
    returning self_slug, self_share_enabled into share_token, share_enabled;
  else
    update public.recipient_profiles
    set self_slug = null,
        self_share_enabled = false,
        self_share_updated_at = now()
    where id = v_profile.id
    returning self_slug, self_share_enabled into share_token, share_enabled;
  end if;

  return next;
end;
$$;

-- Issues a new link for the caller's shared gift profile. The previous link
-- stops working immediately.
create or replace function public.regenerate_gift_profile_share_token()
returns table (share_token text, share_enabled boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  update public.recipient_profiles
  set self_slug = public.generate_gift_profile_share_token(),
      self_share_enabled = true,
      self_share_updated_at = now()
  where user_id = v_uid and is_self is true and self_share_enabled is true
  returning self_slug, self_share_enabled into share_token, share_enabled;

  if not found then
    raise exception 'sharing_disabled' using errcode = 'P0002';
  end if;

  return next;
end;
$$;

-- 6. Import (authenticated importer) -----------------------------------------

-- Creates an independent recipient owned by the caller from a shared gift
-- profile. Atomic, idempotent per (importer, source profile), and safe under
-- concurrent requests thanks to recipient_profiles_user_import_source_unique.
create or replace function public.import_shared_gift_profile(
  p_share_token text,
  p_relationship text default null,
  p_pet_type text default null,
  p_gift_budget_min numeric default null,
  p_gift_budget_max numeric default null,
  p_annual_budget numeric default null
)
returns table (recipient_id uuid, recipient_name text, already_imported boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_source public.recipient_profiles%rowtype;
  v_existing uuid;
  v_new_id uuid;
  v_relationship text := nullif(btrim(coalesce(p_relationship, '')), '');
  v_pet_type text := nullif(btrim(coalesce(p_pet_type, '')), '');
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_share_token is null or p_share_token !~ '^[A-Za-z0-9_-]{8,128}$' then
    raise exception 'profile_unavailable' using errcode = 'P0002';
  end if;

  if (v_relationship is not null and char_length(v_relationship) > 60)
     or (v_pet_type is not null and char_length(v_pet_type) > 60) then
    raise exception 'invalid_relationship' using errcode = '22023';
  end if;

  if (p_gift_budget_min is not null and (p_gift_budget_min < 0 or p_gift_budget_min > 1000000))
     or (p_gift_budget_max is not null and (p_gift_budget_max < 0 or p_gift_budget_max > 1000000))
     or (p_annual_budget is not null and (p_annual_budget < 0 or p_annual_budget > 10000000))
     or (p_gift_budget_min is not null and p_gift_budget_max is not null and p_gift_budget_min > p_gift_budget_max) then
    raise exception 'invalid_budget' using errcode = '22023';
  end if;

  select * into v_source
  from public.recipient_profiles
  where self_slug = p_share_token
    and is_self is true
    and self_share_enabled is true;

  if not found then
    raise exception 'profile_unavailable' using errcode = 'P0002';
  end if;

  if v_source.user_id = v_uid then
    raise exception 'own_profile' using errcode = '22023';
  end if;

  select id into v_existing
  from public.recipient_profiles
  where user_id = v_uid and imported_from_profile_id = v_source.id;

  if v_existing is not null then
    return query
      select rp.id, rp.name, true
      from public.recipient_profiles rp
      where rp.id = v_existing;
    return;
  end if;

  insert into public.recipient_profiles (
    user_id, name, relationship, pet_type, notes, birthday,
    avatar_url, avatar_icon,
    gift_budget_min, gift_budget_max, annual_budget,
    is_self, imported_from_profile_id, imported_at
  )
  values (
    v_uid, btrim(v_source.name),
    v_relationship,
    case when v_relationship = 'Pet' then v_pet_type else null end,
    -- Same limit as the public page (MAX_SHARED_NOTES_LENGTH).
    nullif(left(btrim(coalesce(v_source.notes, '')), 2000), ''),
    -- Only the month and day are shared (as on the public page): the birth year
    -- is never copied. 1604 is the app's "year unknown" marker (a leap year, so
    -- 29 February survives); see src/lib/birthday.ts.
    case
      when v_source.birthday is null then null
      else make_date(
        1604,
        extract(month from v_source.birthday)::integer,
        extract(day from v_source.birthday)::integer
      )
    end,
    null, -- the avatar image is copied separately into the importer's storage folder
    v_source.avatar_icon,
    p_gift_budget_min, p_gift_budget_max, p_annual_budget,
    false, v_source.id, now()
  )
  on conflict (user_id, imported_from_profile_id)
    where imported_from_profile_id is not null
    do nothing
  returning id into v_new_id;

  if v_new_id is null then
    -- A concurrent request imported the same profile first.
    return query
      select rp.id, rp.name, true
      from public.recipient_profiles rp
      where rp.user_id = v_uid and rp.imported_from_profile_id = v_source.id;
    return;
  end if;

  -- Copies exactly what the public page lists: the first 60 distinct interests
  -- and the first 60 distinct things to avoid (MAX_SHARED_PREFERENCES), in the
  -- same (created_at, id) order the page reads them.
  insert into public.recipient_interests (recipient_id, label, category)
  select v_new_id, capped.label, capped.category
  from (
    select prefs.label, prefs.category, prefs.created_at, prefs.id,
      row_number() over (
        partition by prefs.category
        order by prefs.created_at, prefs.id
      ) as position
    from (
      select distinct on (lower(btrim(ri.label)), (lower(coalesce(ri.category, '')) = 'avoid'))
        btrim(ri.label) as label,
        case when lower(coalesce(ri.category, '')) = 'avoid' then 'avoid' else 'interest' end as category,
        ri.created_at,
        ri.id
      from public.recipient_interests ri
      where ri.recipient_id = v_source.id
        and btrim(ri.label) <> ''
      order by lower(btrim(ri.label)), (lower(coalesce(ri.category, '')) = 'avoid'), ri.created_at, ri.id
    ) prefs
  ) capped
  where capped.position <= 60
  order by capped.created_at, capped.id;

  return query
    select rp.id, rp.name, false
    from public.recipient_profiles rp
    where rp.id = v_new_id;
end;
$$;

-- 7. Grants ------------------------------------------------------------------

revoke all on function public.set_gift_profile_sharing(boolean) from public, anon;
revoke all on function public.regenerate_gift_profile_share_token() from public, anon;
revoke all on function public.import_shared_gift_profile(text, text, text, numeric, numeric, numeric) from public, anon;
revoke all on function public.guard_recipient_profile_share_columns() from public, anon, authenticated;

grant execute on function public.set_gift_profile_sharing(boolean) to authenticated, service_role;
grant execute on function public.regenerate_gift_profile_share_token() to authenticated, service_role;
grant execute on function public.import_shared_gift_profile(text, text, text, numeric, numeric, numeric) to authenticated, service_role;
grant execute on function public.generate_gift_profile_share_token() to service_role;
