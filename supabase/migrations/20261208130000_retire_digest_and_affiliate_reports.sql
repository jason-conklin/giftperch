-- Retire the weekly digest and affiliate performance report notification kinds.
--
-- GiftPerch's only optional notification email is now the occasion reminder. The two retired
-- kinds were never implemented (no producer, composer or email was ever built or sent); they
-- existed only as preference flags, per-kind switches and allowed ledger kinds.
--
-- Forward-only and non-destructive:
--   * Nothing is dropped, renamed or deleted, and no preference values are changed. The columns
--     below stay in place, dormant, so application versions still deployed during the transition
--     keep working:
--       user_settings.send_weekly_digest, weekly_digest_opted_in_at,
--       user_settings.send_affiliate_reports, affiliate_reports_opted_in_at,
--       notification_controls.weekly_digest_enabled, affiliate_reports_enabled,
--       the 'weekly_digest' / 'affiliate_report' values allowed by notification_deliveries.kind.
--   * The two helpers every enqueue, claim and send path goes through now recognise only
--     'occasion_reminder'. A retired kind can never count as consented or switched on, whatever
--     the dormant columns hold, so it can't be queued, claimed or sent.
--   * Unsubscribing with scope 'all' still clears the dormant flags too (consent only ever goes
--     down), so notification_unsubscribe is unchanged.
-- Rollback: re-run the two function definitions from 20261207150000_notification_delivery_core.sql.

begin;

create or replace function public.notification_user_consents(p_user_id uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_kind = 'occasion_reminder' and exists (
    select 1
    from public.user_settings s
    join auth.users u on u.id = s.user_id
    where s.user_id = p_user_id
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until < now())
      and s.send_occasion_reminders
      and s.occasion_reminders_opted_in_at is not null
  );
$$;

create or replace function public.notification_kind_enabled(c public.notification_controls, p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select c.sending_enabled and p_kind = 'occasion_reminder' and c.occasion_reminders_enabled;
$$;

revoke all on function public.notification_user_consents(uuid, text) from public, anon, authenticated;
grant execute on function public.notification_user_consents(uuid, text) to service_role;
revoke all on function public.notification_kind_enabled(public.notification_controls, text) from public, anon, authenticated;
grant execute on function public.notification_kind_enabled(public.notification_controls, text) to service_role;

comment on column public.user_settings.send_weekly_digest is
  'Retired (weekly digest removed 2026-12). Dormant: no longer read or written by the app and never honoured for sending.';
comment on column public.user_settings.weekly_digest_opted_in_at is
  'Retired with send_weekly_digest. Dormant.';
comment on column public.user_settings.send_affiliate_reports is
  'Retired (affiliate performance emails removed 2026-12). Dormant: no longer read or written by the app and never honoured for sending.';
comment on column public.user_settings.affiliate_reports_opted_in_at is
  'Retired with send_affiliate_reports. Dormant.';
comment on column public.notification_controls.weekly_digest_enabled is
  'Retired. Ignored by notification_kind_enabled; the weekly digest can no longer be sent.';
comment on column public.notification_controls.affiliate_reports_enabled is
  'Retired. Ignored by notification_kind_enabled; affiliate reports can no longer be sent.';

commit;
