/**
 * Notification worker configuration. Server-only: none of these variables are NEXT_PUBLIC_.
 *
 * Sending is off unless every layer agrees:
 *   1. NOTIFICATIONS_MODE is exactly "live" (anything else, including unset or a typo, is "off"),
 *   2. the worker is started with --live,
 *   3. notification_controls.sending_enabled and the per-kind switch are on in the database,
 *   4. a sending key, a separate usage key, a sender address and the unsubscribe secret are all
 *      present and well-formed, and the two keys are different.
 * A dry run can never send: it only gets the usage client, which has no send method.
 *
 * Keys:
 *   NOTIFICATIONS_RESEND_API_KEY        "Sending access", restricted to mail.giftperch.com. Sends only.
 *   NOTIFICATIONS_RESEND_USAGE_API_KEY  "Full access" (Resend's GET /usage requires it). Used only for
 *                                       GET /usage. Its Resend permissions are still full access.
 */

/**
 * Occasion reminders are the only optional notification email. The weekly digest and affiliate
 * performance reports were retired before they were built (migration 20261208130000); the database
 * still allows their old kind values in the ledger but never treats them as consented or enabled.
 */
export const NOTIFICATION_KINDS = ["occasion_reminder"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationMode = "off" | "dry_run" | "live";

export const DEFAULT_RESEND_API_URL = "https://api.resend.com";
export const DEFAULT_FROM = "GiftPerch <notifications@mail.giftperch.com>";
export const DEFAULT_SITE_URL = "https://www.giftperch.com";
/** The only domain notifications may be sent from (already verified in Resend). */
export const SENDING_DOMAIN = "mail.giftperch.com";

export type WorkerConfig = {
  mode: NotificationMode;
  apiKey: string | null;
  usageApiKey: string | null;
  apiBaseUrl: string;
  from: string;
  siteUrl: string;
  unsubscribeSecret: string | null;
};

type Env = Record<string, string | undefined>;

const clean = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

/** Only the exact strings "dry_run" and "live" turn anything on. */
export function parseMode(raw: string | undefined): NotificationMode {
  const value = clean(raw);
  return value === "live" || value === "dry_run" ? value : "off";
}

/** Test fakes may run on loopback; anything else must be the real Resend API. */
export function isAllowedApiBaseUrl(url: string): boolean {
  if (url === DEFAULT_RESEND_API_URL) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

export function isLoopbackApi(url: string) {
  return url !== DEFAULT_RESEND_API_URL && isAllowedApiBaseUrl(url);
}

/** "Name <local@mail.giftperch.com>" or "local@mail.giftperch.com". */
export function isAllowedFrom(from: string): boolean {
  const match = /^(?:[A-Za-z0-9 .'-]{1,64} <)?([A-Za-z0-9._+-]{1,64})@([A-Za-z0-9.-]+)>?$/.exec(from);
  if (!match) return false;
  const bracketed = from.includes("<");
  if (bracketed !== from.endsWith(">")) return false;
  return match[2].toLowerCase() === SENDING_DOMAIN;
}

export const looksLikeResendKey = (key: string) => /^re_[A-Za-z0-9_]{16,}$/.test(key);

export function loadWorkerConfig(env: Env = process.env): WorkerConfig {
  const apiBaseUrl = clean(env.NOTIFICATIONS_RESEND_API_URL) ?? DEFAULT_RESEND_API_URL;
  return {
    mode: parseMode(env.NOTIFICATIONS_MODE),
    apiKey: clean(env.NOTIFICATIONS_RESEND_API_KEY),
    usageApiKey: clean(env.NOTIFICATIONS_RESEND_USAGE_API_KEY),
    apiBaseUrl: apiBaseUrl.replace(/\/+$/, ""),
    from: clean(env.NOTIFICATIONS_FROM_EMAIL) ?? DEFAULT_FROM,
    siteUrl: (clean(env.NOTIFICATIONS_SITE_URL) ?? DEFAULT_SITE_URL).replace(/\/+$/, ""),
    unsubscribeSecret: clean(env.NOTIFICATION_UNSUBSCRIBE_SECRET),
  };
}

/**
 * Problems with the usage key. Without a valid, separate usage key no reliable usage reading is
 * possible, so nothing may be sent (dry runs report it too).
 */
export function usageKeyProblems(config: Pick<WorkerConfig, "apiKey" | "usageApiKey">): string[] {
  if (!config.usageApiKey || !looksLikeResendKey(config.usageApiKey)) return ["usage_api_key_missing_or_malformed"];
  if (config.apiKey && config.usageApiKey === config.apiKey) return ["usage_key_same_as_send_key"];
  return [];
}

/** Problems that make live sending impossible. An empty list means live sending may proceed. */
export function liveSendingProblems(
  config: WorkerConfig,
  { liveRequested, nodeEnv }: { liveRequested: boolean; nodeEnv?: string },
): string[] {
  const problems: string[] = [];
  if (!liveRequested) problems.push("live_flag_missing");
  if (config.mode !== "live") problems.push("env_mode_not_live");
  if (!isAllowedApiBaseUrl(config.apiBaseUrl)) problems.push("api_url_not_allowed");
  if (!config.apiKey || !looksLikeResendKey(config.apiKey)) problems.push("api_key_missing_or_malformed");
  problems.push(...usageKeyProblems(config));
  if (!isAllowedFrom(config.from)) problems.push("from_not_on_sending_domain");
  if (!config.unsubscribeSecret || config.unsubscribeSecret.length < 32) problems.push("unsubscribe_secret_missing_or_short");
  if (!/^https:\/\//.test(config.siteUrl) && !isLoopbackApi(config.apiBaseUrl)) problems.push("site_url_not_https");
  // Automated tests may only ever talk to a loopback fake.
  if (nodeEnv === "test" && !isLoopbackApi(config.apiBaseUrl)) problems.push("real_api_in_test");
  return problems;
}
