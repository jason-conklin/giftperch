# Deploy runbook: account security, auth redirects and branded auth emails

This release contains:
- **Settings gift profile collapsed by default.**
- **Account information and passwords.** Password status, change/set password, forgot and reset password.
- **Auth hardening.** Signup confirmation lands on the dashboard, clearer auth-link errors, an isolated reset-password screen, and branded email templates.
- **Migration hygiene.** The unapplied `20261017130000` is archived, and `202502XX_…` is renamed to `20250218120000_…`.

Prepared and verified locally on 2026-12-07; production was only read. Evidence is in `../deployment-readiness-report.md` (GiftPerch root).

**Every step from 3 onward changes production. Do them in order, and only once the release is approved.**

> **Supabase CLI 3.x targets the local stack by default.** Every production command below carries `--linked`. A command without it runs against local Docker, or fails.

## Release contents

Include every changed file except these, which belong to separate gifts and recipients work:

```
src/app/gifts/page.tsx
src/components/gifts/GiftSuggestionsPanel.tsx
src/components/gifts/GiftIdeasEmptyState.tsx
src/components/gifts/GiftIdeasEmptyState.module.css
src/components/recipients/RecipientsManager.tsx
```

Commits go straight to `main`. The exact `git add` lists are in step 2.

## Deployment sequence

### 1. Final local verification (done 2026-12-07)

| Check | Result |
|---|---|
| Unit tests | 356/356 |
| `tsc --noEmit` | 0 errors |
| ESLint | 0 errors; 15 warnings, all pre-existing |
| `next build` | succeeds |
| Auth integration suite on GoTrue v2.199.0 | 34/34 strict, 33/33 default |
| Browser flows on a local build | pass |
| Template audit | 0 problems |

Before committing, re-run anything whose files changed since then.

### 2. Commit locally (do not push yet). The obsolete migration is already archived.

The archive and the rename are already in the working tree. Commit them **now**, so the files that the CLI reads in steps 4–6 match `main`. Push only at step 8: on Vercel, pushing to `main` deploys.

**Commit A: migration hygiene** (no app change):

```
git add supabase/migrations/20261017130000_cleanup_legacy_gift_feedback.sql supabase/migrations-archive/ supabase/migrations/202502XX_add_recipient_saved_gift_ideas.sql supabase/migrations/20250218120000_add_recipient_saved_gift_ideas.sql
git commit -m "Archive unapplied feedback cleanup migration; give saved-gift-ideas migration a valid version"
```

`git add` on a deleted path stages the deletion. Git shows the result as two renames.

**Commit B: account security, auth hardening and branded auth emails.** It is one commit because `SettingsPanel.tsx`, `login/page.tsx`, `reset-password/page.tsx` and `accountSecurity.ts` carry changes for several features at once:

```
git add supabase/migrations/20261206150000_current_user_has_password.sql src/app/api/auth/ src/app/auth/forgot-password/ src/app/auth/reset-password/ src/app/auth/login/page.tsx src/app/auth/signup/page.tsx src/app/layout.tsx src/components/auth/AuthLinkLanding.tsx src/components/auth/GoogleSignInButton.tsx src/components/layout/AppLayout.tsx src/components/layout/AppSidebar.tsx src/components/settings/ src/lib/accountIdentity.ts src/lib/accountIdentity.test.ts src/lib/accountSecurity.ts src/lib/accountSecurity.test.ts src/lib/authFormError.ts src/lib/authFormError.test.ts src/lib/authRedirect.ts src/lib/authRedirect.test.ts src/lib/supabaseClient.ts src/server/rateLimit.ts public/email/ scripts/build-auth-email-templates.mjs scripts/preview-auth-email-templates.mjs supabase/templates/ docs/account-information-and-passwords.md docs/auth-email-testing.md docs/deploy-account-security.md
git commit -m "Account information and passwords, auth link hardening, branded auth email templates"
```

Then check that only the gifts and recipients work is left over:

```
git status --short
```

Expected: only the five excluded files.

### 3. Backup and production preflight

1. Confirm the CLI is linked to production:
   ```
   type supabase\.temp\project-ref
   ```
   It must print `xtprcqvzpezaahumuewn`. Also run:
   ```
   npx supabase projects list
   ```
   It must mark that project as linked.
2. Save the current history (SQL Editor, read-only) and keep the output in `private-backups/`:
   ```sql
   select version, name from supabase_migrations.schema_migrations order by version;
   ```
   Expect 11 rows: 20241117000101, 20261017120000, 20261026170000, 20261101120000, 20261101130000, 20261101140000, 20261105120000, 20261106120000, 20261130120000, 20261130150000, 20261202120000.
3. Optional schema and data dump. It needs Docker, and the free plan has no point-in-time recovery:
   ```
   npx supabase db dump --linked -f ../private-backups/schema-2026-12-XX.sql
   npx supabase db dump --linked --data-only -f ../private-backups/data-2026-12-XX.sql
   ```
   Nothing in steps 4–6 modifies or deletes existing data. Repair writes history rows only, and the push adds one function. The dump is a precaution, not a rollback requirement.

### 4. Reconcile migration history

```
npx supabase migration list --linked
npx supabase migration repair --status applied 20241117000202 20241117031001 20250217120000 20250218120000 20250319120000 20250320100000 20261016190000 20261016230000 20261206120000 20261206130000 20261206140000 --linked
npx supabase migration list --linked
```

- These are the 11 migrations whose effects are verified present in production. The evidence is in the readiness report. The earlier "10" plus `20250218120000`, which the CLI used to skip because of its invalid `202502XX` name.
- `repair` inserts history rows only and runs no SQL.
- **Do not** repair `20261017130000` (archived, never applied) or `20261206150000` (pending).
- Rehearsed on a local copy:
  - before repair, `db push` refuses to run, as production would, because older local versions are missing from the remote history;
  - after repair, `list` matches everything except `20261206150000`.

### 5. Confirm only the intended migration is pending

```
npx supabase db push --linked --dry-run
```

The output must list **only** `20261206150000_current_user_has_password.sql`. If it lists anything else, stop.

### 6. Apply the password-status migration

```
npx supabase db push --linked
```

Verify (SQL Editor):

```sql
select proname, prosecdef, proconfig from pg_proc where proname = 'current_user_has_password';
-- one row, prosecdef = true, proconfig = {search_path=""}
select has_function_privilege('anon', 'public.current_user_has_password()', 'execute');          -- false
select has_function_privilege('authenticated', 'public.current_user_has_password()', 'execute'); -- true
```

Then `npx supabase db push --linked --dry-run` should report that the remote database is up to date.

The migration runs before the app deploy so that Settings shows "Password is set" or "Not set" from the first request. Without the function, the app falls back to "Manage password", so the reverse order would also be safe.

### 7. Auth URL configuration: verify only, no change expected

Supabase dashboard → Authentication → URL Configuration:
- **Site URL** must be exactly `https://www.giftperch.com`.
- **Redirect URLs:** keep every existing entry. **Add nothing.**

Why nothing is needed:
- GoTrue v2.199.0 (production's version) accepts any `redirect_to` with the Site URL's scheme, host and port, whatever the path (`request.go`).
- The new `https://www.giftperch.com/auth/reset-password?next=…` therefore passes, as do `/auth/login?redirect=…` and `/`.
- Rehearsed locally with the reset-password path absent from the allowlist: accepted. Apex, foreign and look-alike hosts fell back to the Site URL.
- `https://giftperch.com` 307-redirects to www, so the app always builds www URLs and no apex entry is needed.
- Fallback, only if the first production recovery email's link falls back to the bare Site URL: add exactly `https://www.giftperch.com/auth/reset-password**`. Never add `**` or `https://*.giftperch.com/**`.

**Optional, recommended:** Authentication → Providers → Email (or Sign In / Providers → Email):
- **Secure password change:** on. Sessions older than 24h must reauthenticate before changing the password.
- **Require current password when updating:** on. This makes Supabase, not only the app, demand the current password for password and Google sessions.

Both were tested on the local stack and work with both app flows:
- the Settings dialog signs in afresh with the current password before updating;
- the reset page uses a fresh email-link session, which Supabase exempts by design.

If you turn them on, do it here, so the smoke tests cover them. Note the settings' current values first, for rollback.

Leave SMTP, rate limits, OTP expiry and providers untouched.

### 8. Push to main

```
git push origin main
```

### 9. Verify the Vercel deployment

Wait for the production deployment of the pushed commit to be Ready. Then check:

```
curl -sI https://www.giftperch.com/auth/reset-password
curl -sI https://www.giftperch.com/auth/forgot-password
```

Both should return 200. Before deployment they return 404.

### 10. Verify the email logo

```
curl -sI https://www.giftperch.com/email/giftperch-logo-192.png
```

It must return 200 with `content-type: image/png`. The local file is 8,450 bytes, sha256 `6438f9eb8acba97e2bb6a43cc48b25c365d7996fed2fd195e2a98f615c05575e`. Do not continue to step 12 until this passes.

### 11. Back up the current email templates

Dashboard → Authentication → Emails. For each of the templates below, copy the current **Subject** and **Message body** (source) into `private-backups/auth-email-templates-2026-12-XX/<name>.txt`. The defaults seen in production are recorded in `supabase/templates/README.md` → Rollback.

### 12. Paste the branded templates

| Dashboard template | Subject | Body file | Variables |
|---|---|---|---|
| Confirm sign up | Welcome to GiftPerch! Confirm your email | `supabase/templates/confirmation.html` | ConfirmationURL, Email |
| Magic link | Your GiftPerch sign-in link | `magic_link.html` | ConfirmationURL, Email |
| Reset password | Set or reset your GiftPerch password | `recovery.html` | ConfirmationURL, Email |
| Change email address | Confirm your GiftPerch email change | `email_change.html` | ConfirmationURL, Email, NewEmail |
| Reauthentication | Your GiftPerch verification code | `reauthentication.html` | Token |
| Invite user | You're invited to join GiftPerch | `invite.html` | ConfirmationURL |

- **Required:** the first three. The other three are safe to paste; the app does not send them today.
- For each: paste the subject; switch the body to source view; replace it with the whole file; Save.
- **Security notifications** (Password changed, Email changed, Identity linked/unlinked): the `*_notification.html` files are ready. Enabling them is a separate decision. "Password changed" is the useful one, and would add one email per password change to the smoke tests.
- Do not use the Management API or `supabase config push`. Both need broad credentials, and a sparse `config.toml` can reset other auth settings.
- Keep Resend open and click tracking **off**.

### 13. Production smoke tests

Follow the plan in the readiness report (2 required emails; at most about 6 in total). Check Supabase auth logs and Resend status read-only after each step.

## Rollback

| Layer | How |
|---|---|
| App code | Revert both commits with `git revert <B> <A>`, then push. Alternatively, promote the previous deployment in Vercel (instant). The DB function and history rows are harmless to a reverted app. |
| Migration `20261206150000` | `drop function if exists public.current_user_has_password();` then `npx supabase migration repair --status reverted 20261206150000 --linked`. The app shows "Manage password" without it. |
| History repair | `npx supabase migration repair --status reverted <version> --linked` for any version repaired by mistake. It touches history rows only. |
| Auth settings | Restore the values noted in step 7. The Site URL and allowlist are not changed by this release. |
| Email templates | Paste the step 11 backups back into each template. |
| Logo | Not needed. An unused static file is harmless. |

No data is deleted, so there is nothing to restore.

## Provider behaviour to know (not app bugs)

These were verified against GoTrue v2.199.0 source and on a local stack.

- **Email-link sessions are recovery sessions.** Any session from an email link (magic link, signup confirmation, recovery; amr `otp`) may set a password without the current one, even with "Require current password" on. Supabase documents this. All of these prove control of the inbox, which can request a recovery email anyway, so this is not an escalation.
- **Magic-link and recovery tokens share one column.**
  - A magic-link token relabelled `type=recovery` verifies as a recovery.
  - Requesting a magic link invalidates a pending reset link, and the reverse.
  - The app's `type=recovery` check therefore only chooses which screen to show. It is documented as such and is not a permission.
- **Without "Require current password",** a password session can change the password through the API without the current one. The app's dialog always asks for it, but only the setting makes the server enforce it.
- **Login CSRF.** Implicit-flow links can sign a browser into whichever account the link belongs to. The reset form shows that account's email, which mitigates this. Moving to PKCE would remove it; that is a separate change.
