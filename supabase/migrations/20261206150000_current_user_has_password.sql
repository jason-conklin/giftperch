-- Lets the signed-in user learn one fact about their own account: whether a GiftPerch password is
-- set. Settings uses it to choose between "Change password" and "Set password" for accounts that
-- signed up with Google and never created one.
--
-- Returns only a boolean for auth.uid(). It never returns, compares or measures the password or its
-- hash, takes no arguments (so it cannot be pointed at another user), and is not executable by anon.
--
-- Additive and safe to apply before or after the matching app code: if the function is missing, the
-- app falls back to a neutral "Manage password" flow that verifies by email code.

begin;

create or replace function public.current_user_has_password()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select u.encrypted_password is not null and u.encrypted_password <> ''
      from auth.users u
      where u.id = auth.uid()
    ),
    false
  );
$$;

revoke all on function public.current_user_has_password() from public, anon;
grant execute on function public.current_user_has_password() to authenticated;

comment on function public.current_user_has_password() is
  'True when the calling user has a password set. Returns nothing else about the password.';

commit;
