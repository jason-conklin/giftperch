# Account information and password management

Settings > **Account information** replaced the old "Account Profile" form. It shows the
sign-in email (read-only), its verification status, password management and connected
sign-in methods. Everything goes through Supabase Auth; GiftPerch stores no passwords,
hashes or reset tokens of its own.

## How it works

| Piece | Implementation |
| --- | --- |
| Password status | `public.current_user_has_password()` (migration `20261206150000`): a boolean for `auth.uid()` only, no arguments, not executable by `anon`. If it is missing or fails, Settings shows a neutral **Manage password** (email link). |
| Change password | The dialog asks Supabase to verify the current password with a fresh `signInWithPassword` for the same account, then calls `updateUser({ password, current_password })` on that fresh session. This satisfies Supabase's "Secure password change" and "Require current password" settings whether or not they are on (both modes were tested locally). |
| Set password (Google sign-ups) | Supabase emails a one-time recovery link to the account's own address (`/api/auth/password-reset`). The link opens `/auth/reset-password`. Same user id, Google identity kept, no second account. |
| Forgot password | "Forgot password?" on the login page goes to `/auth/forgot-password`. The reply is the same whether or not the account exists, including when Supabase throttles. Rate limits: 10 requests per 15 minutes per address, plus 3 per 15 minutes per email address (only the hash is stored). |
| Reset page | Accepts only a session created by an email link in the last hour (`amr` = `otp` or `recovery`), or a `token_hash` link verified with `verifyOtp`. An ordinary password or Google session is shown "You're already signed in" instead of the form. Expired, reused and invalid links show "Request a new link". The `?next=` return path is checked with `safeInternalPath`, so the shared-profile import journey continues. |

Passwords exist only in component state while a form is open. They are cleared on close
and on success, and are never logged, stored in browser storage, or sent anywhere except
Supabase Auth. Supabase error messages are mapped to fixed text, so no raw auth errors
reach the UI.

## Sessions after a password change

Supabase signs out **every other session** for the account when the password changes,
and keeps the session that made the change. Browsers that were signed in elsewhere stop
working once their access token expires (the JWT lifetime, 1 hour by default), because their
refresh token is revoked. The reset page follows the same rule: the device that used the
link stays signed in.

## Profile fields Settings no longer edits

Nothing was dropped or migrated. All columns and data stay in place.

| Column | Still used by | Notes |
| --- | --- | --- |
| `profiles.display_name` | Sidebar name and initials; set at signup by `/api/profile` | No longer editable in Settings. Without a value, the sidebar uses the sign-in provider's name (Google `full_name`/`name`), then the email. |
| `profiles.avatar_url` | Sidebar photo; cleaned up on account deletion | No longer uploaded from Settings. Without a value, the sidebar uses the provider's photo (`avatar_url`/`picture`, https only), then initials. A photo that fails to load falls back to initials. |
| `profiles.bio` | Nothing | Obsolete. Kept for now; a later cleanup could drop it, after a backup and with approval. |

PerchPal does not read `profiles`. The gift profile (`recipient_profiles.is_self`) is a
separate concept and is not synced with the account identity.

## Before deploying (needs approval)

1. Apply migration `supabase/migrations/20261206150000_current_user_has_password.sql`.
   It is additive. Without it, Settings shows "Manage password" for everyone.
2. Add this to Supabase Auth > URL Configuration > Redirect URLs:
   `https://www.giftperch.com/auth/reset-password**`
   (add the apex domain too if people use it). Without it, Supabase sends reset links to
   the Site URL, so people land signed in without seeing the password form.
3. Optional hardening in Supabase Auth (the app works either way):
   - Email provider: "Secure password change" on, and "Require current password when
     updating" on.
   - Minimum password length 8, to match the app's own floor (Supabase's default is 6).
   - Leaked password protection, if the plan includes it.
4. Optional: point the Reset Password email template at
   `{{ .SiteURL }}/auth/reset-password?token_hash={{ .TokenHash }}&type=recovery`. This
   avoids link scanners using up the token. The reset page already supports both formats.

## Production smoke tests after deploy

- Email/password account: Settings shows the mask and Change password; change it; sign
  in with the new password; the old one fails; another signed-in browser is signed out
  within an hour.
- Google-only account: Settings shows "No GiftPerch password set", Google sign-in
  "Connected" and the Google name/photo in the sidebar. Set password: the email arrives,
  the link opens the reset page, the password is saved, Google sign-in still works, and
  email + password sign-in works for the same account.
- Account with both: the mask and the Google row both show.
- Forgot password from `/auth/login?redirect=/profile/<token>?import=1`: the email
  arrives, the reset completes, and Continue returns to the shared profile import.
- Open a used reset link again: it shows "expired / not valid".
- Google OAuth sign-in, magic link and email confirmation still return to the right page.
