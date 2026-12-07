# Production auth email testing (Supabase Auth → Resend SMTP)

Nothing in this procedure runs without your explicit approval. Every step sends a real
email from `no-reply@mail.giftperch.com` and counts against the Resend free quota
(100/day, 3,000/month, shared by **every** key on the account, including future
notification keys). Plan on 8–12 emails for one full pass.

## What each layer proves

| Stage | Evidence | Who can check it |
| --- | --- | --- |
| 1. Supabase asked for an email | Auth logs (`query_logs`, auth source): `/recover`, `/otp`, `/signup`, `/user` with a 200 status and a mail event | Claude via Supabase MCP |
| 2. Resend accepted it | Resend email list: a new email from `no-reply@mail.giftperch.com`, with `last_event` = `sent` | Claude via Resend MCP |
| 3. Resend delivered it to the receiving server | `last_event` = `delivered` (or `bounced` / `delivery_delayed` / `failed` / `suppressed`) | Claude via Resend MCP |
| 4. It reached the inbox, not spam | Only visible in the mailbox itself | **You**, unless a test inbox Claude can read is set up (below) |
| 5. The link completed its action | The app shows the expected screen; a new session / password works; auth logs show `/verify` succeeding | You click; Claude confirms via auth logs and the app |

A `sent` status from Resend proves only stage 2. Delivery is stage 3. Seeing the message
and a working link are stages 4–5.

## Test inbox

Use addresses you own. Never use real customers or arbitrary addresses.

- **Easiest (you click the links):** a Gmail address you control, with plus-addressing
  (`you+gp-signup1@gmail.com`, `you+gp-recover1@gmail.com`, …). Each test gets a fresh
  address and lands in the same inbox. Claude checks stages 1–3 and 5, you do stage 4
  and click.
- **More autonomous (optional, free):** Resend's free plan includes inbound email on a
  verified domain and up to 3 inboxes. A receiving address on a subdomain such as
  `test@inbound.giftperch.com` could let Claude read the message through the Resend MCP
  (received emails) and complete stage 4 itself. Received mail counts toward the same
  100/day quota. This needs new MX records in Namecheap, so it is a separate change for
  you to approve. Don't put receiving on `mail.giftperch.com`, because it would change
  the sending domain's DNS.

## Procedure (production, after approval)

Before starting, Claude records the Resend email count and today's usage so the run
stays well inside the free quota.

1. **Signup confirmation:** sign up at `/auth/signup` with a fresh test address. Check
   stages 1–3. Click the link, which should land signed in. Check `/verify` in the auth
   logs.
2. **Magic link:** `/auth/login` → Magic link with the confirmed test address. Check
   stages 1–3 and click: signed in.
3. **Password recovery** (the new flow, needs the pending deploy): `/auth/forgot-password`.
   Check stages 1–3. Click → `/auth/reset-password` → set a password → sign in with it.
   The redirect allowlist entry must exist first, or the link lands on the Site URL.
4. **Expired / reused link:** open the step 3 link a second time. It should show
   "expired / not valid", with no email sent.
5. **Google-only password enrollment** (needs the deploy): needs a Google-only test
   account you control. Settings → Set password → email → link → set. Check that the
   same user id is kept and Google sign-in still works.
6. **Reauthentication email:** GiftPerch doesn't call `reauthenticate()`; the
   password change verifies the current password instead. It's only relevant if you
   later turn on "Secure password change" and a session is older than 24 hours. It
   was tested locally; no production email is needed.
7. **Unknown address:** forgot-password for an address with no account. It should show
   the same message, with no email in Resend and no `/recover` mail event.

Test accounts created in production are listed and deleted afterwards. Deleting needs
your approval.

## If something fails

- Stage 1 missing: the Supabase rate limit (`over_email_send_rate_limit`), wrong Site
  URL, or the request never reached Auth. Check the API/auth logs.
- Stage 1 OK, stage 2 missing: SMTP credentials or host/port. Check the auth logs for
  the SMTP error text. Claude can't read the SMTP settings themselves (see the MCP
  notes).
- `bounced` / `suppressed`: the address is on Resend's suppression list, or the
  receiving server rejected it.
- `delivered`, but not in the inbox: spam folder or DMARC/SPF alignment. Check the
  domain records in Resend.
- The link opens the homepage, not the reset page: the redirect allowlist entry is
  missing.
