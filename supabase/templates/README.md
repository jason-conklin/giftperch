# GiftPerch auth email templates (Supabase Auth)

Branded HTML for the emails Supabase Auth sends through Resend SMTP
(`GiftPerch <no-reply@mail.giftperch.com>`). **Not deployed.** Production still uses Supabase's
default templates until someone pastes these in (see "Deploying").

The files here are generated. Edit `scripts/build-auth-email-templates.mjs`, then run:

```
node scripts/build-auth-email-templates.mjs
```

## Files

| File | Supabase template (dashboard: Authentication → Emails) | Subject | Variables used | Used by GiftPerch |
|---|---|---|---|---|
| `confirmation.html` | Confirm sign up | Welcome to GiftPerch! Confirm your email | `{{ .ConfirmationURL }}`, `{{ .Email }}` | Email/password sign-up; also a magic link requested for an address with no account |
| `magic_link.html` | Magic link | Your GiftPerch sign-in link | `{{ .ConfirmationURL }}`, `{{ .Email }}` | Sign in → Magic link (existing confirmed account) |
| `recovery.html` | Reset password | Set or reset your GiftPerch password | `{{ .ConfirmationURL }}`, `{{ .Email }}` | Forgot password, **and** Settings → Set/Manage password for Google-only accounts (same `resetPasswordForEmail` call), so the copy covers both |
| `email_change.html` | Change email address | Confirm your GiftPerch email change | `{{ .ConfirmationURL }}`, `{{ .Email }}`, `{{ .NewEmail }}` | No email-change screen yet; ready if one is added. With Secure email change on, both addresses get it |
| `reauthentication.html` | Reauthentication | Your GiftPerch verification code | `{{ .Token }}` (6-digit code, shown large) | Not called today (password change verifies the current password) |
| `invite.html` | Invite user | You're invited to join GiftPerch | `{{ .ConfirmationURL }}` | Not used today |
| `password_changed_notification.html` | Security notifications → Password changed | Your GiftPerch password was changed | `{{ .Email }}` | Off by default. Recommended to enable after account security ships |
| `email_changed_notification.html` | Security notifications → Email address changed | Your GiftPerch email address was changed | `{{ .Email }}`, `{{ .OldEmail }}` | Off; only relevant with an email-change screen |
| `identity_linked_notification.html` | Security notifications → Identity linked | A new sign-in method was added to your GiftPerch account | `{{ .Email }}`, `{{ .Provider }}` | Optional |
| `identity_unlinked_notification.html` | Security notifications → Identity unlinked | A sign-in method was removed from your GiftPerch account | `{{ .Email }}`, `{{ .Provider }}` | Optional |

`subjects.json` lists the subjects. Management API keys follow `mailer_subjects_<name>` /
`mailer_templates_<name>_content` (notifications: `mailer_subjects_<name>` with the `_notification`
suffix, enabled by `mailer_notifications_<name without _notification>_enabled`); CLI keys are
`[auth.email.template.<name>]` and `[auth.email.notification.<name without _notification>]`
(for example `[auth.email.notification.password_changed]`).

### Authentication behaviour is unchanged

- Every link is Supabase's own `{{ .ConfirmationURL }}` (the `/auth/v1/verify` link it generates
  today), and the reauthentication email shows Supabase's `{{ .Token }}`. No URL is built by hand,
  shortened, rewritten or tracked; redirects still come from the app's `redirectTo` /
  `emailRedirectTo` and the Site URL.
- Variables are only placed in text and `href` values; Supabase renders templates with Go
  `html/template`, which escapes them.
- Copy makes no specific claims about expiry times ("expires after a short time"), because the
  OTP expiry is a project setting.
- Keep Resend open/click tracking **off** for `mail.giftperch.com` (it is off today): click tracking
  rewrites links and breaks single-use auth links.

### Email client compatibility

Table layout, inline styles, 560px max width, fluid on mobile, `<style>` only for progressive
extras (mobile padding, dark mode). Email-safe font stacks (Georgia headings, Inter/Segoe UI/Arial
body). No JavaScript, web fonts or external CSS. The CTA is a padded link in a coloured cell
(clickable in Outlook). The logo has explicit 96×96 size and alt text; with images blocked the
"GiftPerch" wordmark and tagline (live text) still identify the sender. Dark mode: Apple Mail and
other `prefers-color-scheme` clients get a dark card with a gold button; Gmail's own dark-mode
inversion is not controllable, and the colours were chosen to survive it. Each file is ~7–9 KB
(Gmail clips messages over ~102 KB).

**Validated locally (2026-12-07):**

- A static audit of all 10 files found 0 problems. It checked:
  - only variables that GoTrue provides for each template;
  - a ConfirmationURL button plus a fallback link on the 5 link templates, and no `TokenHash`;
  - no tracking or token parameters, and only https giftperch.com links;
  - exactly one image, the logo, with alt text and a 96×96 size;
  - no script, external CSS, iframe or form;
  - no specific expiry and no unsupported claims;
  - `lang`, viewport, dark-mode and mobile rules;
  - a live-text wordmark.
- An isolated local stack running production's GoTrue version (v2.199.0) rendered 8 templates through Mailpit, with every variable filled, no `{{ }}` and no `<no value>`. The identity linked/unlinked notifications need Google linking, so only the static audit covers them.
- The lowest text contrast is 4.52:1 (the 11px tagline), in both light and dark mode, which passes WCAG AA.

Real-client checks (Gmail web and app, Outlook, Apple Mail, light and dark) have not been done.
Look at the first production emails of the smoke test in each client you have.

### Logo

`https://www.giftperch.com/email/giftperch-logo-192.png` is a 192×192, 8 KB downscale of
`public/giftperch_logo_background.png` (975×975, 233 KB, opaque cream `#f9f2e6` background),
shown at 96×96. The original is untouched. **It must be deployed (it lives in `public/email/`)
before the templates are pasted in**, or emails show the alt text. Check it returns 200 first:
`curl -I https://www.giftperch.com/email/giftperch-logo-192.png`.

## Previewing

```
node scripts/build-auth-email-templates.mjs
node scripts/preview-auth-email-templates.mjs   # http://localhost:4411/
```

`preview/index.html` shows every template at 700px and 375px. Previews use fake values
(`alex@example.com`, code `123456`, a link to `https://www.giftperch.com/#preview-only-not-a-real-link`)
and inline the logo. They are browser renderings, not email-client renderings. No real email is
sent to preview.

## Deploying (when approved)

**Recommended: dashboard, by hand** (no new credentials). Supabase → project `xtprcqvzpezaahumuewn`
→ Authentication → Emails → Templates:

1. Deploy the app first, so `/email/giftperch-logo-192.png` returns 200.
2. **Back up** each template you will change: copy its current Subject and Body into
   `private-backups/auth-email-templates-<date>/` (outside the repo).
3. For each template: paste the Subject from the table and the full contents of the `.html` file
   into "Message body" (source view), Save.
4. Leave SMTP settings, Site URL and redirect URLs untouched.
5. Test once: one magic link to the existing test account (1 email), check the inbox rendering
   and that the link still signs in.

**Alternative: Management API** (`PATCH /v1/projects/xtprcqvzpezaahumuewn/config/auth` with only
the `mailer_subjects_*` / `mailer_templates_*_content` keys). Needs a token with Auth config
read-write (fine-grained `auth_config_write`, which also requires `project_admin_write`), i.e.
broad project-admin power; not worth it for a one-off. Avoid `supabase config push` without a full
`config pull` first: a sparse `config.toml` can reset other auth settings to defaults.

### Rollback

Paste the backed-up subject and body back. Production currently uses Supabase's defaults; the two
seen in real emails were:

- Confirm sign up: subject `Confirm Your Signup`, body
  `<h2>Confirm your signup</h2>\n\n<p>Follow this link to confirm your user:</p>\n<p><a href="{{ .ConfirmationURL }}">Confirm your mail</a></p>`
- Magic link: subject `Your Magic Link`, body
  `<h2>Magic Link</h2>\n\n<p>Follow this link to login:</p>\n<p><a href="{{ .ConfirmationURL }}">Log In</a></p>`

### Optional hardening (not part of this change)

Supabase's verify links are consumed on first GET, so some corporate link scanners can "use" a
link before the person clicks it. The documented mitigation is a token-hash link to an app page
(`?token_hash={{ .TokenHash }}&type=recovery`) that verifies on the page; `/auth/reset-password`
already supports this form. Switching the Reset password template to it changes the auth
mechanism, so it is left as a separate, tested change.
