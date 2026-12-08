-- Controlled-test delivery scope for optional notifications (occasion reminders).
--
-- Adds a database-enforced restriction so the first real delivery can go only to explicitly
-- allow-listed test accounts, identified by their internal user ids. Nothing here is configured
-- through workflow inputs, and no email address is ever supplied: the recipient address still
-- comes from auth.users for the delivery's own user_id.
--
--   notification_controls.delivery_scope
--     'test_only' (the default, and the value this migration sets): only users listed in
--                 notification_test_recipients can have reminders queued, claimed or reserved.
--                 An empty list means nothing can be delivered at all (fail closed).
--     'all'       normal production delivery to every consenting user. Switching to it is a
--                 separate, explicit change (service-role SQL), never done by a workflow.
--
-- The scope is checked at three points: when a reminder is queued (notification_enqueue_occasion_
-- reminder), when a delivery is claimed (notification_claim_next), and again under the global quota
-- lock immediately before a send (notification_reserve_send). Out-of-scope deliveries are never
-- skipped or marked: they are simply not queued, not claimed, or released unchanged.
--
-- Everything else is unchanged: consent, occasion eligibility, kill switches, quota ceilings,
-- dedupe keys, the recently_reminded guard (20261209120000), retries and provider idempotency.
-- The three functions are copied verbatim from their latest migrations with only the marked
-- scope checks added.
--
-- Forward-only. Recovery: set delivery_scope = 'all' and leave the table empty (equivalent to the
-- previous behaviour), or re-run the three function definitions from 20261207150000 /
-- 20261208120000 / 20261209120000; the column and table are inert without these checks.
--
-- Requires 20261209120000.

begin;

alter table public.notification_controls
  add column if not exists delivery_scope text not null default 'test_only';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'notification_controls_delivery_scope'
      and conrelid = 'public.notification_controls'::regclass
  ) then
    alter table public.notification_controls
      add constraint notification_controls_delivery_scope check (delivery_scope in ('test_only', 'all'));
  end if;
end;
$$;

-- Allow-listed test accounts (internal user ids only). Removing the account removes the entry.
create table if not exists public.notification_test_recipients (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

alter table public.notification_test_recipients enable row level security;
revoke all on table public.notification_test_recipients from public, anon, authenticated;

-- True when optional notifications may be delivered to this user under the current scope.
-- Missing controls, an unknown scope or an empty allow-list all mean false.
create or replace function public.notification_delivery_in_scope(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case c.delivery_scope
      when 'all' then true
      when 'test_only' then exists (
        select 1 from public.notification_test_recipients t where t.user_id = p_user_id)
      else false
    end
    from public.notification_controls c
    where c.id
  ), false) and p_user_id is not null;
$$;

-- Queueing: unchanged except the scope check after consent.
create or replace function public.notification_enqueue_occasion_reminder(
  p_id uuid,
  p_user_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_recipient_id uuid,
  p_occurrence_date date,
  p_lead_days smallint,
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
  v_key text;
  v_id uuid;
begin
  if p_source_type not in ('birthday', 'event') or p_lead_days not in (1, 7, 14)
     or p_occurrence_date is null or p_source_id is null or p_recipient_id is null then
    raise exception 'invalid_occasion';
  end if;

  if not public.notification_user_consents(p_user_id, 'occasion_reminder') then
    return 'not_opted_in';
  end if;

  -- Controlled-test scope: while delivery_scope = 'test_only', nothing is queued for anyone who
  -- isn't an allow-listed test account (no row, so nothing can suppress a later real reminder).
  if not public.notification_delivery_in_scope(p_user_id) then
    return 'not_in_test_scope';
  end if;

  -- The occasion must exist and belong to this user (never the user's own "self" profile).
  if p_source_type = 'birthday' then
    if p_source_id <> p_recipient_id or not exists (
      select 1 from public.recipient_profiles r
      where r.id = p_recipient_id and r.user_id = p_user_id and not r.is_self and r.birthday is not null
    ) then
      return 'source_not_found';
    end if;
  elsif not exists (
    select 1
    from public.recipient_events e
    join public.recipient_profiles r on r.id = e.recipient_id
    where e.id = p_source_id and e.recipient_id = p_recipient_id
      and r.user_id = p_user_id and not r.is_self and e.event_date is not null
  ) then
    return 'source_not_found';
  end if;

  -- One decision at a time per occasion (concurrent runs, or a date edit racing a run).
  perform pg_advisory_xact_lock(hashtextextended('giftperch:occasion-reminder:' || p_source_id::text, 0));

  v_key := format('occasion_reminder:%s:%s:%s:%s',
    p_user_id, case p_source_type when 'birthday' then 'b' else 'e' end, p_source_id,
    to_char(p_occurrence_date, 'YYYY-MM-DD'));

  if exists (select 1 from public.notification_deliveries where dedupe_key = v_key) then
    return 'duplicate';
  end if;

  -- The date was edited after a reminder for this occasion may already have gone out: don't remind
  -- again if that happened within this reminder's own lead window (scheduled time minus lead days).
  if public.notification_occasion_reminded_since(
       p_user_id, p_source_type, p_source_id, null, p_scheduled_for - make_interval(days => p_lead_days::int)) then
    return 'recently_reminded';
  end if;

  insert into public.notification_deliveries (
    id, kind, user_id, dedupe_key, scheduled_for, expires_at, next_attempt_at,
    unsubscribe_token_hash, unsubscribe_expires_at
  )
  values (
    p_id, 'occasion_reminder', p_user_id, v_key, p_scheduled_for, p_expires_at, p_scheduled_for,
    p_unsubscribe_token_hash, p_unsubscribe_expires_at
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is null then
    return 'duplicate';
  end if;

  insert into public.notification_occasion_reminders (
    delivery_id, user_id, source_type, source_id, recipient_id, occurrence_date, lead_days
  ) values (v_id, p_user_id, p_source_type, p_source_id, p_recipient_id, p_occurrence_date, p_lead_days);

  return 'queued';
end;
$$;

-- Claiming: unchanged except the scope filter.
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
    -- Controlled-test scope: only allow-listed test accounts while delivery_scope = 'test_only'.
    and public.notification_delivery_in_scope(d.user_id)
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

-- Reserving: unchanged from 20261209120000 except the scope check after the kill-switch check.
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

  -- Controlled-test scope, checked again under the quota lock immediately before any send. The
  -- delivery goes back to its previous status (never skipped), so a real person's reminder is
  -- neither sent nor suppressed while delivery is restricted to test accounts.
  if not public.notification_delivery_in_scope(d.user_id) then
    update public.notification_deliveries
    set status = v_release, claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
    decision := 'not_in_test_scope'; return next; return;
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

  -- Occasion reminders: never a second email about the same occasion. Two deliveries for one
  -- occasion (different occurrence dates, after a date edit) can both be claimed by overlapping
  -- workers; the composer's check runs before either has an attempt, so it can't see the other.
  -- This check runs under the quota lock above, which every reservation in every worker takes,
  -- so the first reservation commits its attempt before the second can look. Only a delivery's
  -- first attempt is checked: a retry keeps its own idempotency key and adds no new email.
  if d.kind = 'occasion_reminder' and d.attempt_count = 0
     and public.notification_occasion_reminder_superseded(d.id) then
    update public.notification_deliveries
    set status = 'skipped', skip_reason = 'recently_reminded',
        claim_token = null, lease_expires_at = null, completed_at = now(), updated_at = now()
    where id = d.id;
    decision := 'recently_reminded'; return next; return;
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

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.notification_delivery_in_scope(uuid)',
    'public.notification_claim_next(uuid, text[], integer)',
    'public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz, bigint, integer, integer)',
    'public.notification_enqueue_occasion_reminder(uuid, uuid, text, uuid, uuid, date, smallint, timestamptz, timestamptz, text, timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

commit;
