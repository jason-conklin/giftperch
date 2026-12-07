/**
 * Branded layout for optional notification emails. Same look as the authentication emails
 * (scripts/build-auth-email-templates.mjs): brand colours, hosted logo, 560px card, bulletproof
 * button, dark-mode overrides. Every dynamic value is HTML-escaped here; callers pass plain text.
 *
 * Each email gets a plain-text part and a footer that says why it was sent, with links to manage
 * preferences and to unsubscribe. Nothing here sends anything.
 */

import type { NotificationKind } from "./config";

const C = {
  page: "#f4efe3",
  card: "#ffffff",
  header: "#f9f2e6",
  border: "#e6dcc3",
  evergreen: "#0f3d3e",
  evergreenDark: "#082f30",
  gold: "#d9c189",
  goldStrong: "#9a6f18",
  text: "#24403f",
  muted: "#587477",
};
const SANS = "'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,Cambria,'Times New Roman',Times,serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only absolute https links (or loopback http in tests) may appear in an email. */
function safeHref(url: string): string {
  const parsed = new URL(url);
  const loopback = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !loopback) throw new Error("email links must be https");
  return escapeHtml(parsed.toString());
}

export const KIND_LABELS: Record<NotificationKind, { name: string; reason: string }> = {
  occasion_reminder: {
    name: "occasion reminders",
    reason: "You're receiving this because you turned on occasion reminders in your GiftPerch settings.",
  },
  weekly_digest: {
    name: "the weekly digest",
    reason: "You're receiving this because you turned on the weekly digest in your GiftPerch settings.",
  },
  affiliate_report: {
    name: "affiliate performance reports",
    reason: "You're receiving this because affiliate performance reports are turned on for your admin account.",
  },
};

export type NotificationEmailContent = {
  kind: NotificationKind;
  subject: string;
  preheader: string;
  eyebrow: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
};

export type NotificationEmailLinks = {
  siteUrl: string;
  preferencesUrl: string;
  unsubscribeUrl: string;
};

export type RenderedEmail = { subject: string; html: string; text: string };

export function renderNotificationEmail(
  content: NotificationEmailContent,
  links: NotificationEmailLinks,
): RenderedEmail {
  const e = escapeHtml;
  const site = safeHref(links.siteUrl);
  const prefs = safeHref(links.preferencesUrl);
  const unsubscribe = safeHref(links.unsubscribeUrl);
  const reason = KIND_LABELS[content.kind].reason;

  const paragraphs = content.paragraphs
    .map(
      (text) =>
        `<p style="margin:0 0 16px 0;font-family:${SANS};font-size:16px;line-height:26px;color:${C.text};" class="gp-text">${e(text)}</p>`,
    )
    .join("\n");

  const button = content.button
    ? `<table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:8px auto 24px auto;">
  <tr>
    <td align="center" bgcolor="${C.evergreen}" style="border-radius:999px;background-color:${C.evergreen};" class="gp-button-cell">
      <a href="${safeHref(content.button.url)}" target="_blank" rel="noopener"
         style="display:inline-block;padding:14px 32px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;border:1px solid ${C.evergreenDark};"
         class="gp-button">${e(content.button.label)}</a>
    </td>
  </tr>
</table>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>${e(content.subject)}</title>
<style>
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:600px) {
    .gp-container { width:100% !important; }
    .gp-pad { padding-left:24px !important; padding-right:24px !important; }
    .gp-heading-xl { font-size:24px !important; line-height:30px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .gp-page { background-color:#0b1f1f !important; }
    .gp-card { background-color:#132b2b !important; border-color:#24403f !important; }
    .gp-text { color:#e8efe9 !important; }
    .gp-heading-xl { color:#f3ead2 !important; }
    .gp-muted, .gp-eyebrow { color:#a9bdbb !important; }
    .gp-link { color:#e6d39f !important; }
    .gp-rule { border-color:#2f5252 !important; }
    .gp-button-cell { background-color:${C.gold} !important; }
    a.gp-button { background-color:${C.gold} !important; color:${C.evergreenDark} !important; border-color:${C.gold} !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${C.page};" class="gp-page">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};">${e(content.preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.page}" style="background-color:${C.page};" class="gp-page">
  <tr>
    <td align="center" style="padding:32px 12px;">
      <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" class="gp-container" style="max-width:560px;width:100%;">
        <tr>
          <td style="background-color:${C.card};border:1px solid ${C.border};border-radius:20px;overflow:hidden;" bgcolor="${C.card}" class="gp-card">
            <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
              <tr>
                <td align="center" bgcolor="${C.header}" style="background-color:${C.header};padding:28px 24px 20px 24px;border-radius:20px 20px 0 0;">
                  <a href="${site}" target="_blank" rel="noopener" style="text-decoration:none;">
                    <img src="${site}email/giftperch-logo-192.png" width="96" height="96" alt="GiftPerch logo" style="display:block;width:96px;height:96px;margin:0 auto;border:0;">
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
                  <p style="margin:0 0 8px 0;font-family:${SANS};font-size:12px;line-height:16px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:${C.goldStrong};" class="gp-eyebrow">${e(content.eyebrow)}</p>
                  <h1 style="margin:0 0 20px 0;font-family:${SERIF};font-size:28px;line-height:34px;font-weight:700;color:${C.evergreen};" class="gp-heading-xl">${e(content.heading)}</h1>
                  ${paragraphs}
                  ${button}
                </td>
              </tr>
              <tr>
                <td class="gp-pad" style="padding:0 40px 32px 40px;">
                  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td style="border-top:1px solid ${C.border};font-size:0;line-height:0;" class="gp-rule">&nbsp;</td></tr></table>
                  <p style="margin:20px 0 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};" class="gp-muted">
                    ${e(reason)}
                    <a href="${prefs}" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">Manage email preferences</a>
                    &nbsp;&middot;&nbsp;
                    <a href="${unsubscribe}" target="_blank" rel="noopener" style="color:${C.evergreen};text-decoration:underline;" class="gp-link">Unsubscribe</a>
                  </p>
                  <p style="margin:12px 0 0 0;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};" class="gp-muted">
                    Account and security emails, like sign-in links and password resets, are always sent and aren't affected by these preferences.
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:20px 24px 0 24px;font-family:${SANS};font-size:12px;line-height:18px;color:${C.muted};" class="gp-muted">
            <a href="${site}" target="_blank" rel="noopener" style="color:${C.muted};text-decoration:none;font-weight:600;" class="gp-muted">GiftPerch</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`;

  const text = [
    content.heading,
    "",
    ...content.paragraphs.flatMap((p) => [p, ""]),
    ...(content.button ? [`${content.button.label}: ${content.button.url}`, ""] : []),
    "--",
    reason,
    `Manage email preferences: ${links.preferencesUrl}`,
    `Unsubscribe: ${links.unsubscribeUrl}`,
    "Account and security emails, like sign-in links and password resets, are always sent and aren't affected by these preferences.",
  ].join("\n");

  return { subject: content.subject, html, text };
}
