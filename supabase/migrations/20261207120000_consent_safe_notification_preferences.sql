-- Consent-safe optional email notification preferences (Phase 1).
--
-- Before this migration:
--   * send_weekly_digest and send_occasion_reminders defaulted to TRUE, and the Settings page
--     showed both boxes ticked to anyone without a row, so a "true" never proved a choice.
--   * Any signed-in user could read and write every column of their own row through the Data
--     API, including the admin-only send_affiliate_reports flag.
--
-- After this migration:
--   * Every optional notification defaults to OFF.
--   * Legacy TRUE values are not treated as consent: they are reset to OFF. Explicit OFF values
--     are untouched. (Production on 2026-12-07: 1 row, every flag already OFF, so a no-op there.)
--   * Each type records when it was switched on (*_opted_in_at), maintained by a trigger, so a
--     future sender can require "flag on AND opted_in_at set" and never trust a bare default.
--   * occasion_reminder_lead_days (1, 7 or 14; default 7) is stored separately and never enables
--     anything by itself.
--   * The Data API roles (anon, authenticated) lose direct access to the table. All reads and
--     writes go through the app's server route, which checks the caller and, for the admin-only
--     flag, server-side admin authorization. RLS stays enabled with its existing owner policy as
--     defence in depth.
--
-- Additive except for the documented reset of legacy TRUE values. No rows are deleted.

begin;

alter table public.user_settings
  alter column send_weekly_digest set default false,
  alter column send_occasion_reminders set default false,
  alter column send_affiliate_reports set default false;

alter table public.user_settings
  add column if not exists occasion_reminder_lead_days smallint not null default 7,
  add column if not exists occasion_reminders_opted_in_at timestamptz,
  add column if not exists weekly_digest_opted_in_at timestamptz,
  add column if not exists affiliate_reports_opted_in_at timestamptz;

alter table public.user_settings
  drop constraint if exists user_settings_occasion_reminder_lead_days_check;
alter table public.user_settings
  add constraint user_settings_occasion_reminder_lead_days_check
  check (occasion_reminder_lead_days in (1, 7, 14));

-- Legacy values carry no evidence of a deliberate choice: switch them off.
-- (Runs before the consent trigger exists, so it leaves the new timestamps NULL.)
update public.user_settings
set send_weekly_digest = false,
    send_occasion_reminders = false,
    send_affiliate_reports = false
where (send_weekly_digest or send_occasion_reminders or send_affiliate_reports)
  and occasion_reminders_opted_in_at is null
  and weekly_digest_opted_in_at is null
  and affiliate_reports_opted_in_at is null;

-- Keeps the opt-in timestamps truthful whatever the client sends: set when a type is switched
-- on, kept while it stays on, cleared when it is switched off.
create or replace function public.user_settings_track_notification_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.send_occasion_reminders then
    new.occasion_reminders_opted_in_at := case
      when tg_op = 'UPDATE' and old.send_occasion_reminders then old.occasion_reminders_opted_in_at
      else now()
    end;
  else
    new.occasion_reminders_opted_in_at := null;
  end if;

  if new.send_weekly_digest then
    new.weekly_digest_opted_in_at := case
      when tg_op = 'UPDATE' and old.send_weekly_digest then old.weekly_digest_opted_in_at
      else now()
    end;
  else
    new.weekly_digest_opted_in_at := null;
  end if;

  if new.send_affiliate_reports then
    new.affiliate_reports_opted_in_at := case
      when tg_op = 'UPDATE' and old.send_affiliate_reports then old.affiliate_reports_opted_in_at
      else now()
    end;
  else
    new.affiliate_reports_opted_in_at := null;
  end if;

  return new;
end;
$$;

revoke all on function public.user_settings_track_notification_consent() from public, anon, authenticated;

drop trigger if exists track_user_settings_notification_consent on public.user_settings;
create trigger track_user_settings_notification_consent
  before insert or update on public.user_settings
  for each row
  execute function public.user_settings_track_notification_consent();

-- Server-only access. The service role (used by the app's authenticated server route) keeps
-- full access; RLS and the existing owner policy stay in place.
revoke all on table public.user_settings from anon, authenticated;

comment on column public.user_settings.send_occasion_reminders is
  'Optional occasion reminder emails. Off by default; only honoured with occasion_reminders_opted_in_at set.';
comment on column public.user_settings.send_weekly_digest is
  'Optional weekly digest emails. Off by default; only honoured with weekly_digest_opted_in_at set.';
comment on column public.user_settings.send_affiliate_reports is
  'Admin-only affiliate report emails. Writable only through the server route after server-side admin authorization.';
comment on column public.user_settings.occasion_reminder_lead_days is
  'Days before an occasion to send a reminder (1, 7 or 14). Never enables reminders by itself.';

commit;
