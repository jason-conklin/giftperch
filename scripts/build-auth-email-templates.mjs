#!/usr/bin/env node
/**
 * Builds GiftPerch's Supabase Auth email templates from one shared layout.
 *
 *   node scripts/build-auth-email-templates.mjs
 *
 * Writes:
 *   supabase/templates/<name>.html          paste-ready HTML for Supabase (Go template variables kept)
 *   supabase/templates/subjects.json        the subject line for each template
 *   supabase/templates/preview/<name>.html  the same email with fake, non-working sample values
 *   supabase/templates/preview/index.html   every preview side by side at desktop and mobile widths
 *
 * No dependencies. Only Supabase's documented template variables are used
 * ({{ .ConfirmationURL }}, {{ .Token }}, {{ .Email }}, {{ .NewEmail }}, {{ .SiteURL }}),
 * so the authentication links and codes are exactly the ones Supabase generates.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "supabase", "templates");
const PREVIEW = path.join(OUT, "preview");

// Brand values from src/app/globals.css (--color-gp-*) and the logo itself.
const C = {
  page: "#f4efe3",
  card: "#ffffff",
  header: "#f9f2e6", // the logo's own background colour, so the logo sits seamlessly
  border: "#e6dcc3",
  evergreen: "#0f3d3e",
  evergreenDark: "#082f30",
  gold: "#d9c189",
  goldStrong: "#9a6f18",
  text: "#24403f",
  muted: "#587477",
  note: "#fbf8ee",
};
const SANS = "'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,Cambria,'Times New Roman',Times,serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";

/** Hosted 192px derivative of public/giftperch_logo_background.png (shown at 96px). */
const LOGO_URL = "https://www.giftperch.com/email/giftperch-logo-192.png";
const SITE_URL = "https://www.giftperch.com";

// ---------------------------------------------------------------------------
// Building blocks (inline styles: many clients ignore <style>)
// ---------------------------------------------------------------------------

const p = (html, extra = "") =>
  `<p style="margin:0 0 16px 0;font-family:${SANS};font-size:16px;line-height:26px;color:${C.text};${extra}" class="gp-text">${html}</p>`;

const button = (href, label) => `
<table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:8px auto 24px auto;">
  <tr>
    <td align="center" bgcolor="${C.evergreen}" style="border-radius:999px;background-color:${C.evergreen};" class="gp-button-cell">
      <a href="${href}" target="_blank" rel="noopener"
         style="display:inline-block;padding:14px 32px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;border:1px solid ${C.evergreenDark};"
         class="gp-button">${label}</a>
    </td>
  </tr>
</table>`;

const fallbackLink = (href) => `
<p style="margin:0 0 8px 0;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};" class="gp-muted">
  Button not working? Copy and paste this link into your browser:
</p>
<p style="margin:0 0 24px 0;font-family:${SANS};font-size:13px;line-height:20px;word-break:break-all;" class="gp-muted">
  <a href="${href}" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;word-break:break-all;" class="gp-link">${href}</a>
</p>`;

const code = (value) => `
<table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:8px auto 24px auto;">
  <tr>
    <td align="center" style="padding:16px 28px;border-radius:12px;background-color:${C.note};border:1px solid ${C.border};" class="gp-note">
      <span style="font-family:${MONO};font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;color:${C.evergreen};" class="gp-heading">${value}</span>
    </td>
  </tr>
</table>`;

const securityNote = (html) => `
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="margin:8px 0 0 0;">
  <tr>
    <td style="padding:14px 16px;background-color:${C.note};border-left:3px solid ${C.gold};border-radius:8px;font-family:${SANS};font-size:14px;line-height:22px;color:${C.text};" class="gp-note gp-text">
      ${html}
    </td>
  </tr>
</table>`;

// ---------------------------------------------------------------------------
// Shared layout
// ---------------------------------------------------------------------------

function layout({ title, preheader, eyebrow, heading, body }) {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>${title}</title>
<style>
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }
  a.gp-button:hover { background-color:#115052 !important; }
  @media only screen and (max-width:600px) {
    .gp-container { width:100% !important; }
    .gp-pad { padding-left:24px !important; padding-right:24px !important; }
    .gp-heading-xl { font-size:24px !important; line-height:30px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .gp-page { background-color:#0b1f1f !important; }
    .gp-card { background-color:#132b2b !important; border-color:#24403f !important; }
    .gp-text { color:#e8efe9 !important; }
    .gp-heading, .gp-heading-xl { color:#f3ead2 !important; }
    .gp-muted, .gp-eyebrow { color:#a9bdbb !important; }
    .gp-note { background-color:#1b3838 !important; border-color:#2f5252 !important; }
    .gp-link { color:#e6d39f !important; }
    .gp-rule { border-color:#2f5252 !important; }
    .gp-button-cell { background-color:${C.gold} !important; }
    a.gp-button { background-color:${C.gold} !important; color:${C.evergreenDark} !important; border-color:${C.gold} !important; }
  }
</style>
<!--[if mso]><style>.gp-button { border:none !important; }</style><![endif]-->
</head>
<body style="margin:0;padding:0;background-color:${C.page};" class="gp-page">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};">${preheader}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.page}" style="background-color:${C.page};" class="gp-page">
  <tr>
    <td align="center" style="padding:32px 12px;">
      <!--[if mso]><table role="presentation" width="560" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" class="gp-container" style="max-width:560px;width:100%;">
        <tr>
          <td style="background-color:${C.card};border:1px solid ${C.border};border-radius:20px;overflow:hidden;" bgcolor="${C.card}" class="gp-card">
            <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
              <tr>
                <td align="center" bgcolor="${C.header}" style="background-color:${C.header};padding:28px 24px 20px 24px;border-radius:20px 20px 0 0;">
                  <a href="${SITE_URL}" target="_blank" rel="noopener" style="text-decoration:none;">
                    <img src="${LOGO_URL}" width="96" height="96" alt="GiftPerch logo" style="display:block;width:96px;height:96px;margin:0 auto;border:0;">
                  </a>
                  <p style="margin:10px 0 0 0;font-family:${SERIF};font-size:22px;line-height:28px;font-weight:700;color:${C.evergreen};">GiftPerch</p>
                  <p style="margin:2px 0 0 0;font-family:${SANS};font-size:11px;line-height:16px;letter-spacing:2px;text-transform:uppercase;color:${C.muted};">Thoughtful gifting, reimagined</p>
                </td>
              </tr>
              <tr>
                <td style="height:3px;line-height:3px;font-size:0;background-color:${C.gold};" bgcolor="${C.gold}">&nbsp;</td>
              </tr>
              <tr>
                <td class="gp-pad" style="padding:36px 40px 28px 40px;">
                  <p style="margin:0 0 8px 0;font-family:${SANS};font-size:12px;line-height:16px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:${C.goldStrong};" class="gp-eyebrow">${eyebrow}</p>
                  <h1 style="margin:0 0 20px 0;font-family:${SERIF};font-size:28px;line-height:34px;font-weight:700;color:${C.evergreen};" class="gp-heading-xl">${heading}</h1>
                  ${body}
                </td>
              </tr>
              <tr>
                <td class="gp-pad" style="padding:0 40px 32px 40px;">
                  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td style="border-top:1px solid ${C.border};font-size:0;line-height:0;" class="gp-rule">&nbsp;</td></tr></table>
                  <p style="margin:20px 0 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};" class="gp-muted">
                    This is an automated message about your GiftPerch account, so replies to this address aren't received.
                    Questions? Visit <a href="${SITE_URL}/contact" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">giftperch.com/contact</a>.
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:20px 24px 0 24px;font-family:${SANS};font-size:12px;line-height:18px;color:${C.muted};" class="gp-muted">
            <a href="${SITE_URL}" target="_blank" rel="noopener" style="color:${C.muted};text-decoration:none;font-weight:600;" class="gp-muted">GiftPerch</a>
            &nbsp;&middot;&nbsp;
            <a href="${SITE_URL}" target="_blank" rel="noopener" style="color:${C.muted};text-decoration:underline;" class="gp-muted">www.giftperch.com</a>
          </td>
        </tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr>
</table>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Templates. Keys match Supabase's template names (dashboard, Management API
// mailer_templates_<key>_content, CLI [auth.email.template.<key>]).
// ---------------------------------------------------------------------------

const LINK = "{{ .ConfirmationURL }}";

export const TEMPLATES = {
  confirmation: {
    dashboard: "Confirm signup",
    subject: "Welcome to GiftPerch! Confirm your email",
    variables: ["{{ .ConfirmationURL }}", "{{ .Email }}"],
    usedBy: "Email and password sign-up (and a magic link requested for an address with no account yet).",
    html: layout({
      title: "Confirm your email",
      preheader: "One quick step to finish setting up your GiftPerch account.",
      eyebrow: "Welcome to GiftPerch",
      heading: "Confirm your email address",
      body: [
        p("Thanks for joining GiftPerch! We're glad you're here."),
        p(
          `Please confirm that <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong> is your email address. Confirming keeps your account secure and lets us send you important account messages.`,
        ),
        button(LINK, "Confirm my email"),
        fallbackLink(LINK),
        securityNote(
          "Didn't create a GiftPerch account? You can safely ignore this email. No account will be activated without this confirmation.",
        ),
      ].join("\n"),
    }),
  },

  recovery: {
    dashboard: "Reset Password",
    subject: "Set or reset your GiftPerch password",
    variables: ["{{ .ConfirmationURL }}", "{{ .Email }}"],
    usedBy:
      "Forgot password (/auth/forgot-password) and Settings > Set/Manage password for accounts without a password, such as Google sign-ups. Both call resetPasswordForEmail through /api/auth/password-reset.",
    html: layout({
      title: "Choose a GiftPerch password",
      preheader: "Use this link to choose a new password for your GiftPerch account.",
      eyebrow: "Account security",
      heading: "Choose a new password",
      body: [
        p(
          `We received a request to set a password for the GiftPerch account <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong>. This works both for resetting a forgotten password and for adding a password to an account you created with Google.`,
        ),
        button(LINK, "Choose my password"),
        fallbackLink(LINK),
        securityNote(
          "This link works once and expires after a short time. If you didn't ask for this, you can ignore this email: your password won't change unless you open the link and choose a new one. If you keep getting these emails, consider changing your password.",
        ),
      ].join("\n"),
    }),
  },

  magic_link: {
    dashboard: "Magic Link",
    subject: "Your GiftPerch sign-in link",
    variables: ["{{ .ConfirmationURL }}", "{{ .Email }}"],
    usedBy: "Sign in > Magic link (/auth/login) for an existing, confirmed account.",
    html: layout({
      title: "Your GiftPerch sign-in link",
      preheader: "Sign in to GiftPerch with one click. No password needed.",
      eyebrow: "Sign in",
      heading: "Here's your sign-in link",
      body: [
        p(
          `Use the button below to sign in to GiftPerch as <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong>.`,
        ),
        button(LINK, "Sign in to GiftPerch"),
        fallbackLink(LINK),
        securityNote(
          "This link works once and expires after a short time. Never forward it: anyone with this link can sign in to your account. If you didn't request it, you can ignore this email.",
        ),
      ].join("\n"),
    }),
  },

  email_change: {
    dashboard: "Change Email Address",
    subject: "Confirm your GiftPerch email change",
    variables: ["{{ .ConfirmationURL }}", "{{ .Email }}", "{{ .NewEmail }}"],
    usedBy:
      "updateUser({ email }). GiftPerch has no email-change screen today; prepared so the template is branded if one is added. With Secure email change on, Supabase sends a link to both the current and the new address, and the change completes only after both are confirmed.",
    html: layout({
      title: "Confirm your email change",
      preheader: "Confirm the change to the email address on your GiftPerch account.",
      eyebrow: "Account security",
      heading: "Confirm your email change",
      body: [
        p(
          `We received a request to change the email address on a GiftPerch account from <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong> to <strong style="color:${C.evergreen};" class="gp-heading">{{ .NewEmail }}</strong>.`,
        ),
        p("If you made this request, confirm it below. You may receive a similar email at the other address; both confirmations may be needed before the change takes effect."),
        button(LINK, "Confirm email change"),
        fallbackLink(LINK),
        securityNote(
          "Didn't request this? Don't open the link. Sign in to GiftPerch and change your password to keep your account secure.",
        ),
      ].join("\n"),
    }),
  },

  reauthentication: {
    dashboard: "Reauthentication",
    subject: "Your GiftPerch verification code",
    variables: ["{{ .Token }}"],
    usedBy:
      "supabase.auth.reauthenticate(). GiftPerch doesn't call it today (the password change verifies the current password instead); prepared for consistency.",
    html: layout({
      title: "Your GiftPerch verification code",
      preheader: "Your GiftPerch verification code is inside.",
      eyebrow: "Account security",
      heading: "Confirm it's you",
      body: [
        p("Enter this code in GiftPerch to confirm a change to your account:"),
        code("{{ .Token }}"),
        securityNote(
          "This code expires after a short time. GiftPerch will never ask you for it by phone, email or chat. If you didn't request it, someone may know your password: change it from Settings.",
        ),
      ].join("\n"),
    }),
  },

  invite: {
    dashboard: "Invite user",
    subject: "You're invited to join GiftPerch",
    variables: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}"],
    usedBy: "Admin invitations (inviteUserByEmail). Not used by GiftPerch today; prepared for consistency.",
    html: layout({
      title: "You're invited to GiftPerch",
      preheader: "You've been invited to create a GiftPerch account.",
      eyebrow: "You're invited",
      heading: "Join GiftPerch",
      body: [
        p("You've been invited to create a GiftPerch account: a calm place to keep track of the people you shop for, their interests and upcoming occasions."),
        button(LINK, "Accept invitation"),
        fallbackLink(LINK),
        securityNote("Not expecting this invitation? You can safely ignore this email."),
      ].join("\n"),
    }),
  },

  // Security notifications: informational, no link or code. Off by default in
  // Supabase; each one enabled sends an extra email (counts toward the quota).
  password_changed_notification: {
    dashboard: "Security notifications > Password changed",
    subject: "Your GiftPerch password was changed",
    variables: ["{{ .Email }}"],
    notification: true,
    usedBy: "Sent after any password change or reset, if enabled. Recommended to enable once account security ships.",
    html: layout({
      title: "Your GiftPerch password was changed",
      preheader: "The password for your GiftPerch account was just changed.",
      eyebrow: "Account security",
      heading: "Your password was changed",
      body: [
        p(
          `The password for the GiftPerch account <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong> was just changed or set.`,
        ),
        p("If this was you, there's nothing else to do."),
        securityNote(
          `Didn't change your password? Reset it right away from <a href="${SITE_URL}/auth/forgot-password" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">giftperch.com/auth/forgot-password</a> so only you can sign in.`,
        ),
      ].join("\n"),
    }),
  },

  email_changed_notification: {
    dashboard: "Security notifications > Email address changed",
    subject: "Your GiftPerch email address was changed",
    variables: ["{{ .Email }}", "{{ .OldEmail }}"],
    notification: true,
    usedBy: "Sent after an email change completes, if enabled. Only relevant once GiftPerch offers email changes.",
    html: layout({
      title: "Your GiftPerch email address was changed",
      preheader: "The email address on your GiftPerch account was changed.",
      eyebrow: "Account security",
      heading: "Your email address was changed",
      body: [
        p(
          `The email address on your GiftPerch account was changed from <strong style="color:${C.evergreen};" class="gp-heading">{{ .OldEmail }}</strong> to <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong>.`,
        ),
        securityNote(
          `Didn't make this change? Contact us through <a href="${SITE_URL}/contact" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">giftperch.com/contact</a> as soon as possible.`,
        ),
      ].join("\n"),
    }),
  },

  identity_linked_notification: {
    dashboard: "Security notifications > Identity linked",
    subject: "A new sign-in method was added to your GiftPerch account",
    variables: ["{{ .Email }}", "{{ .Provider }}"],
    notification: true,
    usedBy: "Sent when a sign-in method (for example Google) is linked to the account, if enabled.",
    html: layout({
      title: "A sign-in method was added",
      preheader: "A new way to sign in was added to your GiftPerch account.",
      eyebrow: "Account security",
      heading: "A sign-in method was added",
      body: [
        p(
          `<strong style="color:${C.evergreen};" class="gp-heading">{{ .Provider }}</strong> sign-in was linked to the GiftPerch account <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong>.`,
        ),
        securityNote(
          `Don't recognize this? Reset your password from <a href="${SITE_URL}/auth/forgot-password" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">giftperch.com/auth/forgot-password</a> and contact us through giftperch.com/contact.`,
        ),
      ].join("\n"),
    }),
  },

  identity_unlinked_notification: {
    dashboard: "Security notifications > Identity unlinked",
    subject: "A sign-in method was removed from your GiftPerch account",
    variables: ["{{ .Email }}", "{{ .Provider }}"],
    notification: true,
    usedBy: "Sent when a sign-in method is unlinked from the account, if enabled.",
    html: layout({
      title: "A sign-in method was removed",
      preheader: "A sign-in method was removed from your GiftPerch account.",
      eyebrow: "Account security",
      heading: "A sign-in method was removed",
      body: [
        p(
          `<strong style="color:${C.evergreen};" class="gp-heading">{{ .Provider }}</strong> sign-in was removed from the GiftPerch account <strong style="color:${C.evergreen};" class="gp-heading">{{ .Email }}</strong>.`,
        ),
        securityNote(
          `Don't recognize this? Reset your password from <a href="${SITE_URL}/auth/forgot-password" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">giftperch.com/auth/forgot-password</a> and contact us through giftperch.com/contact.`,
        ),
      ].join("\n"),
    }),
  },
};

// ---------------------------------------------------------------------------
// Previews: fake, non-working values only.
// ---------------------------------------------------------------------------

const SAMPLE = {
  "{{ .ConfirmationURL }}": "https://www.giftperch.com/#preview-only-not-a-real-link",
  "{{ .Email }}": "alex@example.com",
  "{{ .NewEmail }}": "alex.new@example.com",
  "{{ .Token }}": "123456",
  "{{ .SiteURL }}": "https://www.giftperch.com",
  "{{ .OldEmail }}": "alex.old@example.com",
  "{{ .Provider }}": "Google",
};

// Previews inline the logo so they also work before the hosted copy is deployed.
const LOGO_FILE = path.join(ROOT, "public", "email", "giftperch-logo-192.png");
const LOGO_DATA_URI = `data:image/png;base64,${readFileSync(LOGO_FILE).toString("base64")}`;

function previewOf(html) {
  let out = html.split(LOGO_URL).join(LOGO_DATA_URI);
  for (const [variable, value] of Object.entries(SAMPLE)) out = out.split(variable).join(value);
  if (/\{\{/.test(out)) throw new Error("A template variable has no preview value.");
  return out.replace(
    "<body ",
    `<body data-preview="Preview with sample values. Links do not work." `,
  );
}

function previewIndex() {
  const cards = Object.entries(TEMPLATES)
    .map(
      ([name, t]) => `
  <section>
    <h2>${t.dashboard} <small>(${name}.html)</small></h2>
    <p class="subject"><strong>Subject:</strong> ${t.subject}</p>
    <div class="frames">
      <figure><figcaption>Desktop (700px)</figcaption><iframe src="${name}.html" width="700" height="900" title="${t.dashboard} desktop preview"></iframe></figure>
      <figure><figcaption>Mobile (375px)</figcaption><iframe src="${name}.html" width="375" height="900" title="${t.dashboard} mobile preview"></iframe></figure>
    </div>
  </section>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>GiftPerch auth email previews</title>
<style>
 body{font-family:system-ui,Segoe UI,sans-serif;background:#eee;margin:0;padding:24px;color:#0f3d3e}
 .banner{background:#fff3cd;border:1px solid #e0c36a;padding:12px 16px;border-radius:8px;margin-bottom:24px}
 section{background:#fff;border-radius:12px;padding:16px 20px;margin-bottom:24px}
 h2{margin:0 0 4px}small{font-weight:400;color:#587477}.subject{margin:0 0 12px}
 .frames{display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start}
 figure{margin:0}figcaption{font-size:13px;color:#587477;margin-bottom:6px}
 iframe{border:1px solid #ccc;border-radius:8px;background:#fff}
</style></head><body>
<p class="banner"><strong>Browser previews with sample values.</strong> Links are fake and do nothing. These show the
HTML in a browser engine, not how Gmail, Outlook or Apple Mail will render it; see README.md for client testing.</p>
${cards}
</body></html>`;
}

// ---------------------------------------------------------------------------

mkdirSync(PREVIEW, { recursive: true });
const subjects = {};
for (const [name, t] of Object.entries(TEMPLATES)) {
  writeFileSync(path.join(OUT, `${name}.html`), t.html);
  writeFileSync(path.join(PREVIEW, `${name}.html`), previewOf(t.html));
  subjects[name] = t.subject;
}
writeFileSync(path.join(OUT, "subjects.json"), JSON.stringify(subjects, null, 2) + "\n");
writeFileSync(path.join(PREVIEW, "index.html"), previewIndex());

const sizes = Object.entries(TEMPLATES).map(([n, t]) => `${n} ${Buffer.byteLength(t.html)}B`);
console.log(`Wrote ${Object.keys(TEMPLATES).length} templates to supabase/templates (${sizes.join(", ")}).`);
