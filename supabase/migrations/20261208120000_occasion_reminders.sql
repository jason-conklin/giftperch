-- Occasion reminder emails (Phase 3): delivery timezone, a per-reminder occasion snapshot, and the
-- queueing and rescheduling functions the worker uses. Additive; changes no existing row.
--
-- Nothing here sends email or turns anything on. Reminders still need the person's explicit opt-in
-- (Phase 1), the global and per-kind switches in notification_controls (all off), and a worker run
-- with live sending configured (Phase 2).
--
-- Timezone (user_settings.timezone): an IANA name such as America/New_York, detected by the
-- browser or chosen by the person. It never turns any notification on. Reminders aim for 9 AM in
-- this timezone; people without one get no reminders until it is known (never assumed UTC/Eastern).
-- The app validates names against the runtime's timezone database; the database checks the shape.
--
-- Occasion snapshot (notification_occasion_reminders): which occasion and which occurrence a queued
-- reminder is about. Ids and a date only: no names, labels, notes or addresses. Names are read at
-- send time, and the occasion is re-validated then (deleted, moved or no longer wanted -> skipped).
-- It deliberately has no foreign key to recipients or events: deleting an occasion must not delete
-- the delivery ledger rows that count toward the email quota.

begin;

-- ---------------------------------------------------------------------------
-- Delivery timezone on user_settings.
-- ---------------------------------------------------------------------------

alter table public.user_settings
  add column if not exists timezone text,
  add column if not exists timezone_source text,
  add column if not exists timezone_updated_at timestamptz;

alter table public.user_settings drop constraint if exists user_settings_timezone_format;
alter table public.user_settings
  add constraint user_settings_timezone_format check (
    timezone is null
    or (length(timezone) between 1 and 64 and timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$')
  );

alter table public.user_settings drop constraint if exists user_settings_timezone_source;
alter table public.user_settings
  add constraint user_settings_timezone_source check (
    (timezone is null) = (timezone_source is null)
    and (timezone_source is null or timezone_source in ('detected', 'manual'))
  );

comment on column public.user_settings.timezone is
  'IANA timezone for reminder delivery (about 9 AM local). Never enables any notification.';
comment on column public.user_settings.timezone_source is
  '''detected'' (browser, may be refreshed automatically) or ''manual'' (chosen in Settings; never replaced by detection).';

-- ---------------------------------------------------------------------------
-- Occasion snapshot per queued reminder.
-- ---------------------------------------------------------------------------

create table if not exists public.notification_occasion_reminders (
  delivery_id uuid primary key references public.notification_deliveries (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  source_type text not null check (source_type in ('birthday', 'event')),
  -- recipient_profiles.id for birthdays, recipient_events.id for events.
  source_id uuid not null,
  recipient_id uuid not null,
  occurrence_date date not null,
  lead_days smallint not null check (lead_days in (1, 7, 14)),
  created_at timestamptz not null default now()
);

create index if not exists notification_occasion_reminders_source_idx
  on public.notification_occasion_reminders (user_id, source_type, source_id, occurrence_date);

alter table public.notification_occasion_reminders enable row level security;
revoke all on table public.notification_occasion_reminders from public, anon, authenticated;

comment on table public.notification_occasion_reminders is
  'Which occasion occurrence each queued reminder is about (ids and a date only). Server only.';

-- ---------------------------------------------------------------------------
-- Was the person reminded about this occasion (any reminder other than p_exclude_delivery_id) at or
-- after p_since? "Reminded" includes a send that may have reached the provider: sent, a send in
-- progress, an ambiguous result, or abandoned after attempts. The time is when it was sent (or the
-- last attempt), never when it was queued, so separate occurrences a year apart never interfere,
-- and a date postponed beyond the lead window still gets its own reminder.
-- ---------------------------------------------------------------------------

create or replace function public.notification_occasion_reminded_since(
  p_user_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_exclude_delivery_id uuid,
  p_since timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.notification_occasion_reminders o
    join public.notification_deliveries d on d.id = o.delivery_id
    where o.user_id = p_user_id
      and o.source_type = p_source_type
      and o.source_id = p_source_id
      and (p_exclude_delivery_id is null or d.id <> p_exclude_delivery_id)
      and d.attempt_count > 0
      and d.status in ('sent', 'sending', 'ambiguous', 'abandoned')
      and coalesce(d.sent_at, d.last_attempt_at, d.first_attempt_at) >= p_since
  );
$$;

-- The same check for a queued reminder, just before it is sent (a date edited and then edited back
-- while it waited must not produce a second email). Its window is its own scheduled time minus its
-- lead days.
create or replace function public.notification_occasion_reminder_superseded(p_delivery_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.notification_occasion_reminded_since(
      o.user_id, o.source_type, o.source_id, d.id, d.scheduled_for - make_interval(days => o.lead_days::int))
    from public.notification_occasion_reminders o
    join public.notification_deliveries d on d.id = o.delivery_id
    where o.delivery_id = p_delivery_id
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- Queueing one occasion reminder.
--
-- The dedupe key is derived here, not taken from the caller:
--   occasion_reminder:<user>:<b|e>:<source id>:<occurrence date>
-- It names the user, the occasion and the occurrence, but not the lead time, so changing
-- "remind me 7 days before" to "1 day before" can never produce a second reminder for the same
-- occurrence.
--
-- Returns:
--   queued             a delivery and its snapshot were created
--   duplicate          this occurrence already has a reminder (any status)
--   not_opted_in       no explicit consent (or the account isn't active)
--   source_not_found   the occasion doesn't exist or isn't this user's
--   recently_reminded  the person was already reminded about this occasion (another date) during
--                      this reminder's lead window, e.g. the date was corrected after a reminder
--                      went out. See notification_occasion_reminded_since.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Rescheduling a claimed delivery that was never attempted (e.g. the person shortened their
-- reminder lead time after it was queued, so it isn't due yet). The delivery keeps its identity,
-- so the occurrence still gets at most one reminder.
--
-- Returns: rescheduled | not_claimed | already_attempted | invalid_window
-- ---------------------------------------------------------------------------

create or replace function public.notification_reschedule_claim(
  p_delivery_id uuid,
  p_claim_token uuid,
  p_scheduled_for timestamptz,
  p_expires_at timestamptz,
  p_lead_days smallint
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

  -- An attempt may have reached the provider: never move it (retries must stay identical).
  if d.attempt_count > 0 or exists (
    select 1 from public.notification_send_attempts a where a.delivery_id = d.id
  ) then
    update public.notification_deliveries
    set status = public.notification_release_status(d.id), claim_token = null, lease_expires_at = null,
        next_attempt_at = now() + interval '15 minutes', updated_at = now()
    where id = d.id;
    return 'already_attempted';
  end if;

  if p_scheduled_for is null or p_expires_at is null or p_scheduled_for <= now()
     or p_expires_at <= p_scheduled_for or p_expires_at > now() + interval '60 days' then
    update public.notification_deliveries
    set status = 'skipped', skip_reason = 'reschedule_invalid', completed_at = now(),
        claim_token = null, lease_expires_at = null, updated_at = now()
    where id = d.id;
    return 'invalid_window';
  end if;

  update public.notification_deliveries
  set status = 'pending', scheduled_for = p_scheduled_for, next_attempt_at = p_scheduled_for,
      expires_at = p_expires_at, claim_token = null, lease_expires_at = null, updated_at = now()
  where id = d.id;

  if p_lead_days in (1, 7, 14) then
    update public.notification_occasion_reminders set lead_days = p_lead_days where delivery_id = d.id;
  end if;

  return 'rescheduled';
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
    'public.notification_enqueue_occasion_reminder(uuid, uuid, text, uuid, uuid, date, smallint, timestamptz, timestamptz, text, timestamptz)',
    'public.notification_reschedule_claim(uuid, uuid, timestamptz, timestamptz, smallint)',
    'public.notification_occasion_reminded_since(uuid, text, uuid, uuid, timestamptz)',
    'public.notification_occasion_reminder_superseded(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

commit;
