-- Durable request rate limiting for the shared gift profile routes, kept in Postgres so limits
-- hold across server instances and restarts. Fixed windows, one row per key and window.
--
-- Only the server (service role) can use it: RLS is on with no policies, and the function is not
-- executable by anon or authenticated users. Keys are opaque to the database: the app sends a
-- scope plus an HMAC of the client address or user id, never a raw IP address.
--
-- Additive and safe to apply before or after the matching app code: the app allows requests
-- (and logs) if the function is missing or errors.

begin;

create table if not exists public.request_rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (key, window_start)
);

alter table public.request_rate_limits enable row level security;
revoke all on table public.request_rate_limits from public, anon, authenticated;

create index if not exists request_rate_limits_window_start_idx
  on public.request_rate_limits (window_start);

create or replace function public.consume_request_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, retry_after integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_start timestamptz;
  v_hits integer;
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 200
     or p_limit is null or p_limit < 1 or p_limit > 100000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_arguments';
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.request_rate_limits as r (key, window_start, hits)
  values (p_key, v_window_start, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  -- Opportunistic housekeeping keeps the table small without a scheduled job.
  if random() < 0.01 then
    delete from public.request_rate_limits
    where window_start < now() - interval '1 day';
  end if;

  allowed := v_hits <= p_limit;
  retry_after := greatest(
    1,
    ceil(extract(epoch from (v_window_start + make_interval(secs => p_window_seconds) - now())))::integer
  );
  return next;
end;
$$;

revoke all on function public.consume_request_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_request_rate_limit(text, integer, integer) to service_role;

commit;
