-- Occasion reminders: close the overlapping-worker race after an occasion date edit (Phase 4).
--
-- The race (before this migration):
--   1. Reminder A is queued for an occasion's date D1.
--   2. Worker 1 claims A; its composer finds the occasion still on D1 and nothing superseding A.
--   3. The person edits the occasion to D2. Worker 2's producer queues reminder B for D2 (A has no
--      attempt yet, so enqueue's "recently reminded" check passes).
--   4. Worker 2 claims B; its composer finds the occasion on D2 and A not yet attempted.
--   5. Both reserve and send. A and B are separate deliveries with separate idempotency keys,
--      so neither the ledger's unique key nor Resend's idempotency stops the second email.
--
-- The fix: notification_reserve_send re-runs notification_occasion_reminder_superseded for a
-- reminder's first attempt, under the global quota lock it already takes. Reservations are
-- serialized across all workers by that lock, and an attempt is committed inside the same
-- transaction, so whichever reservation comes second sees the first and is skipped
-- ('recently_reminded'). Nothing else in the function changes.
--
-- Replaces one function (same signature, same return type, same grants); changes no data.
-- Rollback: re-run notification_reserve_send from 20261207150000_notification_delivery_core.sql.

begin;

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

revoke all on function public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz, bigint, integer, integer) from public, anon, authenticated;
grant execute on function public.notification_reserve_send(uuid, uuid, integer, integer, timestamptz, bigint, integer, integer) to service_role;

commit;
