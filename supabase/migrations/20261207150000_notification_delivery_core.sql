-- Notification delivery core (Phase 2): kill switches, a delivery ledger with database-enforced
-- deduplication, per-attempt quota reservations, run summaries and one-click unsubscribe.
--
-- Nothing here sends email. The worker (scripts/run-notifications.ts) drives these functions, and
-- every switch starts OFF. Only the server (service role) can use any of it: RLS is on with no
-- policies, and no function is executable by anon or authenticated users.
--
-- Stored per delivery: kind, the recipient's user id, timing, state, attempt counts, the provider
-- message id and a sanitized error code. Never an email address, subject or body.
--
-- Quota policy (configurable in notification_controls, enforced in notification_quota_state):
--   optional sends are allowed only while, after the send,
--     account-wide usage <= account limit - auth reserve - safety buffer   (100-50-10 = 40/day, 3000-1000-500 = 1500/month)
--     our own optional sends <= optional cap                               (40/day, 1500 in any 31 days)
--   "account-wide usage" is the provider's own count (auth emails included, read from Resend's
--   GET /usage) plus our sends that may not be reflected in it yet. Our accepted sends from the last
--   usage_reflection_grace_seconds before a reading are assumed NOT to be in it (the provider's
--   counting delay is undocumented), so they can be counted twice: conservative, never short.
--   These are application limits, not provider-enforced quotas: Supabase Auth sends through the same
--   Resend account and can't be held back by them.

begin;

-- ---------------------------------------------------------------------------
-- Controls: one row, everything off by default.
-- ---------------------------------------------------------------------------

create table if not exists public.notification_controls (
  id boolean primary key default true check (id),
  sending_enabled boolean not null default false,
  occasion_reminders_enabled boolean not null default false,
  weekly_digest_enabled boolean not null default false,
  affiliate_reports_enabled boolean not null default false,
  daily_account_limit integer not null default 100,
  daily_auth_reserve integer not null default 50,
  daily_optional_cap integer not null default 40,
  daily_safety_buffer integer not null default 10,
  monthly_account_limit integer not null default 3000,
  monthly_auth_reserve integer not null default 1000,
  monthly_optional_cap integer not null default 1500,
  monthly_safety_buffer integer not null default 500,
  usage_max_age_seconds integer not null default 120,
  usage_reflection_grace_seconds integer not null default 120,
  max_attempts smallint not null default 3,
  note text check (note is null or length(note) <= 500),
  updated_at timestamptz not null default now(),
  constraint notification_controls_daily_sane check (
    daily_account_limit > 0 and daily_auth_reserve >= 0 and daily_safety_buffer >= 0
    and daily_optional_cap >= 0
    and daily_optional_cap <= daily_account_limit - daily_auth_reserve - daily_safety_buffer
  ),
  constraint notification_controls_monthly_sane check (
    monthly_account_limit > 0 and monthly_auth_reserve >= 0 and monthly_safety_buffer >= 0
    and monthly_optional_cap >= 0
    and monthly_optional_cap <= monthly_account_limit - monthly_auth_reserve - monthly_safety_buffer
  ),
  constraint notification_controls_usage_age check (usage_max_age_seconds between 10 and 900),
  constraint notification_controls_reflection_grace check (usage_reflection_grace_seconds between 30 and 3600),
  constraint notification_controls_attempts check (max_attempts between 1 and 5)
);

-- For databases that already have the table from an earlier draft of this migration.
alter table public.notification_controls
  add column if not exists usage_reflection_grace_seconds integer not null default 120;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'notification_controls_reflection_grace'
      and conrelid = 'public.notification_controls'::regclass
  ) then
    alter table public.notification_controls
      add constraint notification_controls_reflection_grace check (usage_reflection_grace_seconds between 30 and 3600);
  end if;
end;
$$;

insert into public.notification_controls (id) values (true) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Deliveries: one row per intended email. dedupe_key is unique, so a repeated or concurrent
-- scheduler run can never queue the same notification twice.
-- ---------------------------------------------------------------------------

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('occasion_reminder', 'weekly_digest', 'affiliate_report')),
  user_id uuid not null references auth.users (id) on delete cascade,
  dedupe_key text not null check (dedupe_key ~ '^[a-z_]{1,32}:[A-Za-z0-9:_.-]{1,200}$'),
  scheduled_for timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'pending' check (
    status in ('pending', 'sending', 'sent', 'ambiguous', 'failed', 'skipped', 'abandoned')
  ),
  attempt_count smallint not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  last_attempt_at timestamptz,
  claim_token uuid,
  lease_expires_at timestamptz,
  run_id uuid,
  provider_message_id text check (provider_message_id is null or provider_message_id ~ '^[A-Za-z0-9-]{1,128}$'),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$'),
  skip_reason text check (skip_reason is null or skip_reason ~ '^[a-z0-9_]{1,64}$'),
  unsubscribe_token_hash text not null check (unsubscribe_token_hash ~ '^[0-9a-f]{64}$'),
  unsubscribe_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz,
  constraint notification_deliveries_dedupe_key_key unique (dedupe_key),
  constraint notification_deliveries_unsubscribe_token_key unique (unsubscribe_token_hash),
  constraint notification_deliveries_window check (expires_at > scheduled_for),
  constraint notification_deliveries_claim check (
    (status = 'sending') = (claim_token is not null and lease_expires_at is not null)
  )
);

create index if not exists notification_deliveries_due_idx
  on public.notification_deliveries (next_attempt_at)
  where status in ('pending', 'ambiguous');
create index if not exists notification_deliveries_user_kind_idx
  on public.notification_deliveries (user_id, kind);
create index if not exists notification_deliveries_sending_idx
  on public.notification_deliveries (lease_expires_at)
  where status = 'sending';

-- ---------------------------------------------------------------------------
-- Attempts: one row per quota reservation (a request we are about to make, or made).
--   reserved   request about to be sent or in flight
--   accepted   provider accepted it (counts as sent)
--   rejected   provider definitely did not send it (does not use quota)
--   ambiguous  outcome unknown: may or may not have been sent
-- ---------------------------------------------------------------------------

create table if not exists public.notification_send_attempts (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references public.notification_deliveries (id) on delete cascade,
  attempt_number smallint not null check (attempt_number >= 1),
  reserved_at timestamptz not null default now(),
  outcome text not null default 'reserved' check (outcome in ('reserved', 'accepted', 'rejected', 'ambiguous')),
  http_status smallint,
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,64}$'),
  provider_daily_used integer,
  provider_monthly_used integer,
  usage_observed_at timestamptz,
  completed_at timestamptz,
  constraint notification_send_attempts_number_key unique (delivery_id, attempt_number)
);

create index if not exists notification_send_attempts_reserved_at_idx
  on public.notification_send_attempts (reserved_at);

-- ---------------------------------------------------------------------------
-- Runs: counts-only summaries for each worker run (dry or live).
-- ---------------------------------------------------------------------------

create table if not exists public.notification_runs (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('dry_run', 'live')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text not null default 'running' check (outcome in ('running', 'completed', 'stopped', 'failed')),
  stop_reason text check (stop_reason is null or stop_reason ~ '^[a-z0-9_]{1,64}$'),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  provider_daily_used integer,
  provider_monthly_used integer
);

alter table public.notification_controls enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.notification_send_attempts enable row level security;
alter table public.notification_runs enable row level security;

revoke all on table public.notification_controls from public, anon, authenticated;
revoke all on table public.notification_deliveries from public, anon, authenticated;
revoke all on table public.notification_send_attempts from public, anon, authenticated;
revoke all on table public.notification_runs from public, anon, authenticated;
revoke all on sequence public.notification_send_attempts_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Has the user explicitly opted in to this kind (flag on AND consent timestamp recorded), with a
-- confirmed, active account?
create or replace function public.notification_user_consents(p_user_id uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_settings s
    join auth.users u on u.id = s.user_id
    where s.user_id = p_user_id
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until < now())
      and case p_kind
        when 'occasion_reminder' then s.send_occasion_reminders and s.occasion_reminders_opted_in_at is not null
        when 'weekly_digest' then s.send_weekly_digest and s.weekly_digest_opted_in_at is not null
        when 'affiliate_report' then s.send_affiliate_reports and s.affiliate_reports_opted_in_at is not null
        else false
      end
  );
$$;

create or replace function public.notification_kind_enabled(c public.notification_controls, p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select c.sending_enabled and case p_kind
    when 'occasion_reminder' then c.occasion_reminders_enabled
    when 'weekly_digest' then c.weekly_digest_enabled
    when 'affiliate_report' then c.affiliate_reports_enabled
    else false
  end;
$$;

-- Database clock, read by the worker immediately BEFORE it reads provider usage. Using the
-- database's own clock for every timestamp comparison avoids worker clock skew.
create or replace function public.notification_clock()
returns timestamptz
language sql
volatile
set search_path = ''
as $$ select clock_timestamp(); $$;

-- The quota arithmetic, in one place. Used by reservations and by dry runs.
-- p_daily_used / p_monthly_used: the provider's account-wide counts (auth emails included).
-- p_observed_at: notification_clock() read just before those counts were read.
-- p_includes_attempt_id: an attempt the counts are known to include (usage taken from that
-- attempt's own send response), or null.
-- p_daily_limit / p_monthly_limit: the provider's own limits from GET /usage, or null when the
-- reading didn't include them. A provider limit below our configured account limit fails closed.
-- Returns usage_ok = false when the counts are missing, stale, regressed or implausible: send
-- nothing then.
drop function if exists public.notification_quota_state(integer, integer, timestamptz);
drop function if exists public.notification_quota_state(integer, integer, timestamptz, bigint);
create or replace function public.notification_quota_state(
  p_daily_used integer,
  p_monthly_used integer,
  p_observed_at timestamptz,
  p_includes_attempt_id bigint default null,
  p_daily_limit integer default null,
  p_monthly_limit integer default null
)
returns table (
  usage_ok boolean,
  usage_problem text,
  ours_today integer,
  ours_month integer,
  in_flight_today integer,
  in_flight_month integer,
  unconfirmed_today integer,
  unconfirmed_month integer,
  daily_remaining integer,
  monthly_remaining integer,
  remaining integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.notification_controls;
  v_day_start timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  v_month_start timestamptz := now() - interval '31 days';
  v_cutoff timestamptz;
  v_seen_today integer;
  v_prior_daily integer;
begin
  select * into c from public.notification_controls where id;
  if not found then
    usage_ok := false; usage_problem := 'controls_missing';
    remaining := 0; daily_remaining := 0; monthly_remaining := 0;
    return next; return;
  end if;

  -- Accepted sends completed after v_cutoff may not be in the provider's counts yet: the provider's
  -- counting delay is undocumented (about 16 seconds was observed once), so a grace period before
  -- the reading is treated as unconfirmed too.
  v_cutoff := coalesce(p_observed_at, now()) - make_interval(secs => c.usage_reflection_grace_seconds);

  -- in_flight_*: our sends the provider's counts may not include yet: every request still in
  -- flight or with an unknown outcome, plus accepted sends completed after v_cutoff (including a
  -- concurrent worker's), except the one attempt the counts are known to include.
  -- unconfirmed_*: the accepted part of that (used to tell "over budget" from "waiting for the
  -- provider to catch up").
  -- Counting a send twice only makes the estimate more conservative.
  -- seen_today: accepted sends completed before v_cutoff, which the provider's daily count must
  -- therefore already include.
  select
    count(*) filter (where a.reserved_at >= v_day_start and a.outcome in ('reserved', 'accepted', 'ambiguous')),
    count(*) filter (where a.outcome in ('reserved', 'accepted', 'ambiguous')),
    count(*) filter (where a.reserved_at >= v_day_start and (
      a.outcome in ('reserved', 'ambiguous')
      or (a.outcome = 'accepted' and a.completed_at > v_cutoff
          and a.id is distinct from p_includes_attempt_id))),
    count(*) filter (where
      a.outcome in ('reserved', 'ambiguous')
      or (a.outcome = 'accepted' and a.completed_at > v_cutoff
          and a.id is distinct from p_includes_attempt_id)),
    count(*) filter (where a.reserved_at >= v_day_start and a.outcome = 'accepted' and a.completed_at > v_cutoff
      and a.id is distinct from p_includes_attempt_id),
    count(*) filter (where a.outcome = 'accepted' and a.completed_at > v_cutoff
      and a.id is distinct from p_includes_attempt_id),
    count(*) filter (where a.reserved_at >= v_day_start and a.outcome = 'accepted'
      and (a.completed_at <= v_cutoff or a.id = p_includes_attempt_id))
  into ours_today, ours_month, in_flight_today, in_flight_month, unconfirmed_today, unconfirmed_month, v_seen_today
  from public.notification_send_attempts a
  where a.reserved_at >= least(v_day_start, v_month_start);

  -- The highest daily count recorded with an earlier reading from today. Counts never go down
  -- within a UTC day, so a lower reading means a stale or inconsistent response.
  select max(a.provider_daily_used) into v_prior_daily
  from public.notification_send_attempts a
  where a.reserved_at >= v_day_start
    and a.usage_observed_at >= v_day_start
    and a.usage_observed_at < coalesce(p_observed_at, now());

  usage_problem := case
    when p_daily_used is null or p_monthly_used is null or p_observed_at is null then 'usage_missing'
    when p_observed_at > clock_timestamp() then 'usage_from_future'
    when p_observed_at < clock_timestamp() - make_interval(secs => c.usage_max_age_seconds) then 'usage_stale'
    when p_daily_used < 0 or p_monthly_used < 0 then 'usage_invalid'
    when p_daily_limit is not null and p_daily_limit <= 0 then 'usage_invalid'
    when p_monthly_limit is not null and p_monthly_limit <= 0 then 'usage_invalid'
    when p_daily_used > c.daily_account_limit * 10 or p_monthly_used > c.monthly_account_limit * 10 then 'usage_implausible'
    -- The provider's own limit is lower than the policy assumes (a plan change): stop.
    when p_daily_limit < c.daily_account_limit or p_monthly_limit < c.monthly_account_limit then 'usage_limit_mismatch'
    -- The provider counts our own accepted sends, so its numbers can't be below the ones it has seen.
    when p_daily_used < v_seen_today then 'usage_below_ledger'
    when v_prior_daily is not null and p_daily_used < v_prior_daily
      and p_observed_at >= v_day_start then 'usage_regressed'
    else null
  end;
  usage_ok := usage_problem is null;

  if not usage_ok then
    daily_remaining := 0; monthly_remaining := 0; remaining := 0;
    return next; return;
  end if;

  daily_remaining := least(
    (c.daily_account_limit - c.daily_auth_reserve - c.daily_safety_buffer) - (p_daily_used + in_flight_today),
    c.daily_optional_cap - ours_today
  );
  monthly_remaining := least(
    (c.monthly_account_limit - c.monthly_auth_reserve - c.monthly_safety_buffer) - (p_monthly_used + in_flight_month),
    c.monthly_optional_cap - ours_month
  );
  daily_remaining := greatest(daily_remaining, 0);
  monthly_remaining := greatest(monthly_remaining, 0);
  remaining := least(daily_remaining, monthly_remaining);
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- Queueing
-- ---------------------------------------------------------------------------

-- Queues one notification if the user has opted in. Idempotent on dedupe_key.
create or replace function public.notification_enqueue(
  p_id uuid,
  p_kind text,
  p_user_id uuid,
  p_dedupe_key text,
  p_scheduled_for timestamptz,
  p_expires_at timestamptz,
  p_unsubscribe_token_hash text,
  p_unsubscribe_expires_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.notification_user_consents(p_user_id, p_kind) then
    return 'not_opted_in';
  end if;

  insert into public.notification_deliveries (
    id, kind, user_id, dedupe_key, scheduled_for, expires_at, next_attempt_at,
    unsubscribe_token_hash, unsubscribe_expires_at
  )
  values (
    p_id, p_kind, p_user_id, p_dedupe_key, p_scheduled_for, p_expires_at, p_scheduled_for,
    p_unsubscribe_token_hash, p_unsubscribe_expires_at
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  return case when v_id is null then 'duplicate' else 'queued' end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Worker state machine
-- ---------------------------------------------------------------------------

-- Run at the start of every worker run. Claims whose worker vanished become 'ambiguous' if a
-- request may have been made (an attempt was reserved), otherwise they return to 'pending'.
-- Expired work is closed, and ambiguous work past the provider's idempotency window (24 hours,
-- used here with a 1-hour margin) is abandoned rather than retried blind.
create or replace function public.notification_recover()
returns table (recovered_pending integer, recovered_ambiguous integer, expired integer, abandoned integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  with lost as (
    select d.id,
      exists (
        select 1 from public.notification_send_attempts a
        where a.delivery_id = d.id and a.outcome in ('reserved', 'ambiguous')
      ) as maybe_sent
    from public.notification_deliveries d
    where d.status = 'sending' and d.lease_expires_at < now()
    for update of d skip locked
  ),
  marked as (
    update public.notification_send_attempts a
    set outcome = 'ambiguous', error_code = coalesce(a.error_code, 'worker_lost'), completed_at = now()
    from lost
    where a.delivery_id = lost.id and a.outcome = 'reserved'
    returning a.delivery_id
  ),
  upd as (
    update public.notification_deliveries d
    set status = case when lost.maybe_sent then 'ambiguous' else 'pending' end,
        claim_token = null,
        lease_expires_at = null,
        last_error_code = case when lost.maybe_sent then 'worker_lost' else d.last_error_code end,
        next_attempt_at = now() + interval '15 minutes',
        updated_at = now()
    from lost
    where d.id = lost.id
    returning lost.maybe_sent
  )
  select count(*) filter (where not maybe_sent), count(*) filter (where maybe_sent)
  into recovered_pending, recovered_ambiguous
  from upd;

  update public.notification_deliveries
  set status = 'skipped', skip_reason = 'expired', completed_at = now(), updated_at = now()
  where status = 'pending' and expires_at <= now();
  get diagnostics expired = row_count;

  update public.notification_deliveries
  set status = 'abandoned',
      skip_reason = case when expires_at <= now() then 'expired_while_ambiguous' else 'idempotency_window_elapsed' end,
      completed_at = now(), updated_at = now()
  where status = 'ambiguous'
    and (expires_at <= now() or first_attempt_at is null or first_attempt_at < now() - interval '23 hours');
  get diagnostics abandoned = row_count;

  return next;
end;
$$;

-- Claims the next due delivery of the given kinds for this worker, or returns no row.
create or replace function public.notification_claim_next(
  p_run_id uuid,
  p_kinds text[],
  p_lease_seconds integer
)
returns table (delivery_id uuid, claim_token uuid, kind text, user_id uuid, attempt_count smallint, retrying_ambiguous boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.notification_controls;
  v_id uuid;
  v_was text;
  v_token uuid := gen_random_uuid();
begin
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception 'invalid_lease';
  end if;
  select * into c from public.notification_controls where id;
  if not found or not c.sending_enabled then
    return;
  end if;

  select d.id, d.status into v_id, v_was
  from public.notification_deliveries d
  where d.status in ('pending', 'ambiguous')
    and d.kind = any (p_kinds)
    and public.notification_kind_enabled(c, d.kind)
    and d.next_attempt_at <= now()
    and d.scheduled_for <= now()
    and d.expires_at > now()
    and (d.status = 'pending' or d.first_attempt_at >= now() - interval '23 hours')
  order by d.scheduled_for, d.created_at
  limit 1
  for update skip locked;

  if v_id is null then
    return;
  end if;

  update public.notification_deliveries d
  set status = 'sending', claim_token = v_token,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      run_id = p_run_id, updated_at = now()
  where d.id = v_id;

  return query
    select d.id, v_token, d.kind, d.user_id, d.attempt_count, v_was = 'ambiguous'
    from public.notification_deliveries d where d.id = v_id;
end;
$$;

-- The status a claimed delivery returns to when it is released without a definitive outcome.
create or replace function public.notification_release_status(p_delivery_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when exists (
    select 1 from public.notification_send_attempts a
    where a.delivery_id = p_delivery_id and a.outcome = 'ambiguous'
  ) then 'ambiguous' else 'pending' end;
$$;

-- Final checks and quota reservation, serialized across all workers. Must be called immediately
-- before each send request. Rechecks the kill switches, the claim, expiry, consent and quota.
-- Returns decision = 'reserved' with the attempt number to send, or the reason nothing may be sent
-- (and puts the delivery into the right state).
drop function if exists public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz);
drop function if exists public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz, bigint);
create or replace function public.notification_reserve_send(
  p_delivery_id uuid,
  p_claim_token uuid,
  p_daily_used integer,
  p_monthly_used integer,
  p_observed_at timestamptz,
  p_includes_attempt_id bigint default null,
  p_daily_limit integer default null,
  p_monthly_limit integer default null
)
returns table (
  decision text,
  attempt_number smallint,
  attempt_id bigint,
  reserved_at timestamptz,
  daily_remaining integer,
  monthly_remaining integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.notification_controls;
  d public.notification_deliveries;
  q record;
  v_release text;
  v_attempt smallint;
begin
  -- One reservation at a time across every worker, so concurrent runs can't overspend.
  perform pg_advisory_xact_lock(hashtextextended('giftperch:notification-quota', 0));

  select * into c from public.notification_controls where id;
  select * into d from public.notification_deliveries where id = p_delivery_id for update;

  if d.id is null or d.status <> 'sending' or d.claim_token is distinct from p_claim_token then
    decision := 'not_claimed'; return next; return;
  end if;

  v_release := public.notification_release_status(d.id);

  if c.id is null or not public.notification_kind_enabled(c, d.kind) then
    update public.notification_deliveries
    set status = v_release, claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
    decision := 'disabled'; return next; return;
  end if;

  if d.expires_at <= now() then
    update public.notification_deliveries
    set status = case when v_release = 'ambiguous' then 'abandoned' else 'skipped' end,
        skip_reason = case when v_release = 'ambiguous' then 'expired_while_ambiguous' else 'expired' end,
        claim_token = null, lease_expires_at = null, completed_at = now(), updated_at = now()
    where id = d.id;
    decision := 'expired'; return next; return;
  end if;

  if v_release = 'ambiguous' and (d.first_attempt_at is null or d.first_attempt_at < now() - interval '23 hours') then
    update public.notification_deliveries
    set status = 'abandoned', skip_reason = 'idempotency_window_elapsed',
        claim_token = null, lease_expires_at = null, completed_at = now(), updated_at = now()
    where id = d.id;
    decision := 'idempotency_window_elapsed'; return next; return;
  end if;

  if not public.notification_user_consents(d.user_id, d.kind) then
    update public.notification_deliveries
    set status = 'skipped', skip_reason = 'consent_revoked',
        claim_token = null, lease_expires_at = null, completed_at = now(), updated_at = now()
    where id = d.id;
    decision := 'consent_revoked'; return next; return;
  end if;

  if d.attempt_count >= c.max_attempts then
    update public.notification_deliveries
    set status = case when v_release = 'ambiguous' then 'abandoned' else 'failed' end,
        skip_reason = 'max_attempts',
        claim_token = null, lease_expires_at = null, completed_at = now(), updated_at = now()
    where id = d.id;
    decision := 'max_attempts'; return next; return;
  end if;

  select * into q from public.notification_quota_state(
    p_daily_used, p_monthly_used, p_observed_at, p_includes_attempt_id, p_daily_limit, p_monthly_limit);
  daily_remaining := q.daily_remaining;
  monthly_remaining := q.monthly_remaining;

  if not q.usage_ok or q.remaining < 1 then
    update public.notification_deliveries
    set status = v_release, claim_token = null, lease_expires_at = null,
        next_attempt_at = case
          when not q.usage_ok then now() + interval '15 minutes'
          -- Short only because recent sends aren't confirmed in the provider's counts yet: retry
          -- after the grace period instead of tomorrow.
          when q.daily_remaining + q.unconfirmed_today >= 1 and q.monthly_remaining + q.unconfirmed_month >= 1
            then now() + make_interval(secs => c.usage_reflection_grace_seconds + 60)
          when q.daily_remaining < 1 then date_trunc('day', now() at time zone 'utc') at time zone 'utc' + interval '1 day'
          else now() + interval '6 hours'
        end,
        updated_at = now()
    where id = d.id;
    decision := case
      when not q.usage_ok then q.usage_problem
      when q.daily_remaining + q.unconfirmed_today >= 1 and q.monthly_remaining + q.unconfirmed_month >= 1
        then 'awaiting_provider_count'
      when q.daily_remaining < 1 then 'daily_quota'
      else 'monthly_quota'
    end;
    return next; return;
  end if;

  v_attempt := d.attempt_count + 1;
  reserved_at := clock_timestamp();
  insert into public.notification_send_attempts as a (
    delivery_id, attempt_number, reserved_at, provider_daily_used, provider_monthly_used, usage_observed_at
  ) values (d.id, v_attempt, reserved_at, p_daily_used, p_monthly_used, p_observed_at)
  returning a.id into attempt_id;

  update public.notification_deliveries
  set attempt_count = v_attempt,
      first_attempt_at = coalesce(first_attempt_at, now()),
      last_attempt_at = now(),
      updated_at = now()
  where id = d.id;

  decision := 'reserved';
  attempt_number := v_attempt;
  daily_remaining := daily_remaining - 1;
  monthly_remaining := monthly_remaining - 1;
  return next;
end;
$$;

-- Records the outcome of a reserved attempt.
--   p_result: 'accepted' | 'rejected_permanent' | 'rejected_retryable' | 'ambiguous'
create or replace function public.notification_record_result(
  p_delivery_id uuid,
  p_claim_token uuid,
  p_attempt_number smallint,
  p_result text,
  p_http_status smallint,
  p_error_code text,
  p_provider_message_id text,
  p_retry_after_seconds integer
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.notification_deliveries;
  v_retry interval := make_interval(secs => greatest(coalesce(p_retry_after_seconds, 0), 60));
begin
  if p_result not in ('accepted', 'rejected_permanent', 'rejected_retryable', 'ambiguous') then
    raise exception 'invalid_result';
  end if;

  select * into d from public.notification_deliveries where id = p_delivery_id for update;
  if d.id is null or d.status <> 'sending' or d.claim_token is distinct from p_claim_token then
    return 'not_claimed';
  end if;

  update public.notification_send_attempts
  set outcome = case p_result
        when 'accepted' then 'accepted'
        when 'ambiguous' then 'ambiguous'
        else 'rejected'
      end,
      http_status = p_http_status,
      error_code = p_error_code,
      completed_at = clock_timestamp()
  where delivery_id = d.id and attempt_number = p_attempt_number and outcome = 'reserved';
  if not found then
    raise exception 'attempt_not_reserved';
  end if;

  if p_result = 'accepted' then
    update public.notification_deliveries
    set status = 'sent', provider_message_id = p_provider_message_id, last_error_code = null,
        sent_at = now(), completed_at = now(), claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  elsif p_result = 'rejected_permanent' then
    update public.notification_deliveries
    set status = case when public.notification_release_status(d.id) = 'ambiguous' then 'abandoned' else 'failed' end,
        last_error_code = p_error_code,
        completed_at = now(), claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  elsif p_result = 'rejected_retryable' then
    update public.notification_deliveries
    set status = public.notification_release_status(d.id),
        last_error_code = p_error_code, next_attempt_at = now() + v_retry,
        claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  else
    update public.notification_deliveries
    set status = 'ambiguous', last_error_code = p_error_code,
        next_attempt_at = now() + greatest(v_retry, interval '15 minutes'),
        claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  end if;

  return 'recorded';
end;
$$;

-- Releases a claim before any request was reserved: either closes it (p_skip_reason set) or puts it
-- back for a later run.
create or replace function public.notification_release_claim(
  p_delivery_id uuid,
  p_claim_token uuid,
  p_skip_reason text,
  p_error_code text,
  p_delay_seconds integer
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.notification_deliveries;
begin
  select * into d from public.notification_deliveries where id = p_delivery_id for update;
  if d.id is null or d.status <> 'sending' or d.claim_token is distinct from p_claim_token then
    return 'not_claimed';
  end if;

  if p_skip_reason is not null then
    update public.notification_deliveries
    set status = 'skipped', skip_reason = p_skip_reason, last_error_code = p_error_code,
        completed_at = now(), claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  else
    update public.notification_deliveries
    set status = public.notification_release_status(d.id), last_error_code = p_error_code,
        next_attempt_at = now() + make_interval(secs => greatest(coalesce(p_delay_seconds, 0), 60)),
        claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
  end if;
  return 'released';
end;
$$;

-- Read-only summary of due work for dry runs: counts by kind and the consent decision, no user data.
create or replace function public.notification_due_summary(p_kinds text[])
returns table (kind text, status text, consent boolean, kind_enabled boolean, deliveries integer)
language sql
stable
security definer
set search_path = ''
as $$
  select d.kind, d.status,
    public.notification_user_consents(d.user_id, d.kind),
    public.notification_kind_enabled(c, d.kind),
    count(*)::integer
  from public.notification_deliveries d
  cross join public.notification_controls c
  where c.id
    and d.status in ('pending', 'ambiguous')
    and d.kind = any (p_kinds)
    and d.next_attempt_at <= now()
    and d.scheduled_for <= now()
    and d.expires_at > now()
  group by 1, 2, 3, 4;
$$;

-- ---------------------------------------------------------------------------
-- Unsubscribe. Tokens are opaque: the link carries a random-looking token, the database keeps only
-- its SHA-256, and the token maps to one delivery (and so one user and one kind). Only optional
-- notification preferences can change; account and security emails are not affected.
-- ---------------------------------------------------------------------------

-- Read-only: what would this token unsubscribe from? Never returns user data.
create or replace function public.notification_unsubscribe_lookup(p_token_hash text)
returns table (status text, kind text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d record;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    status := 'invalid'; return next; return;
  end if;
  select x.kind, x.unsubscribe_expires_at into d
  from public.notification_deliveries x where x.unsubscribe_token_hash = p_token_hash;
  if not found then
    status := 'invalid';
  elsif d.unsubscribe_expires_at <= now() then
    status := 'expired';
  else
    status := 'valid'; kind := d.kind;
  end if;
  return next;
end;
$$;

-- p_scope: 'kind' turns off the kind this email was about; 'all' turns off every optional email.
-- Idempotent. Queued deliveries that are no longer wanted are skipped.
create or replace function public.notification_unsubscribe(p_token_hash text, p_scope text)
returns table (status text, kind text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  d record;
begin
  if p_scope not in ('kind', 'all') then
    raise exception 'invalid_scope';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    status := 'invalid'; return next; return;
  end if;
  select x.user_id, x.kind, x.unsubscribe_expires_at into d
  from public.notification_deliveries x where x.unsubscribe_token_hash = p_token_hash;
  if not found then
    status := 'invalid'; return next; return;
  end if;
  if d.unsubscribe_expires_at <= now() then
    status := 'expired'; return next; return;
  end if;

  insert into public.user_settings (user_id) values (d.user_id) on conflict (user_id) do nothing;

  update public.user_settings s
  set send_occasion_reminders = case when p_scope = 'all' or d.kind = 'occasion_reminder' then false else s.send_occasion_reminders end,
      send_weekly_digest = case when p_scope = 'all' or d.kind = 'weekly_digest' then false else s.send_weekly_digest end,
      send_affiliate_reports = case when p_scope = 'all' or d.kind = 'affiliate_report' then false else s.send_affiliate_reports end
  where s.user_id = d.user_id;

  update public.notification_deliveries x
  set status = 'skipped', skip_reason = 'unsubscribed', completed_at = now(), updated_at = now()
  where x.user_id = d.user_id
    and x.status in ('pending', 'ambiguous')
    and (p_scope = 'all' or x.kind = d.kind);

  status := 'unsubscribed'; kind := d.kind;
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissions: server only.
-- ---------------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.notification_user_consents(uuid, text)',
    'public.notification_kind_enabled(public.notification_controls, text)',
    'public.notification_clock()',
    'public.notification_quota_state(integer, integer, timestamptz, bigint, integer, integer)',
    'public.notification_enqueue(uuid, text, uuid, text, timestamptz, timestamptz, text, timestamptz)',
    'public.notification_recover()',
    'public.notification_claim_next(uuid, text[], integer)',
    'public.notification_release_status(uuid)',
    'public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz, bigint, integer, integer)',
    'public.notification_record_result(uuid, uuid, smallint, text, smallint, text, text, integer)',
    'public.notification_release_claim(uuid, uuid, text, text, integer)',
    'public.notification_due_summary(text[])',
    'public.notification_unsubscribe_lookup(text)',
    'public.notification_unsubscribe(text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

comment on table public.notification_controls is
  'Kill switches and quota policy for optional notification email. Every switch defaults to off.';
comment on table public.notification_deliveries is
  'One row per intended optional notification. No addresses, subjects or bodies are stored.';
comment on table public.notification_send_attempts is
  'Quota reservations: one per send request. Counts toward the optional-email budget unless rejected.';
comment on table public.notification_runs is
  'Counts-only summaries of notification worker runs.';

commit;
