/**
 * Optional email notification preferences, shared by the Settings page and the
 * server route that stores them. Occasion reminders are GiftPerch's only
 * optional notification email.
 *
 * Reminders are OFF unless the person deliberately turned them on: a missing
 * row, a missing value, null or anything other than literal `true` reads as
 * off. The reminder lead time is a separate setting and never turns reminders
 * on by itself.
 *
 * Account and security emails (sign-in links, password resets, email changes)
 * are sent by Supabase Auth and are not controlled by anything here.
 */

import { normalizeTimeZone, type StoredTimezone } from "./timezone";

export const REMINDER_LEAD_DAY_OPTIONS = [1, 7, 14] as const;
export type ReminderLeadDays = (typeof REMINDER_LEAD_DAY_OPTIONS)[number];
export const DEFAULT_REMINDER_LEAD_DAYS: ReminderLeadDays = 7;

export type NotificationPreferences = {
  occasionReminders: boolean;
  reminderLeadDays: ReminderLeadDays;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: Readonly<NotificationPreferences> = Object.freeze({
  occasionReminders: false,
  reminderLeadDays: DEFAULT_REMINDER_LEAD_DAYS,
});

/** The stored row, as the server reads it (any field may be missing). */
export type UserSettingsRow = {
  send_occasion_reminders?: boolean | null;
  occasion_reminder_lead_days?: number | null;
  timezone?: string | null;
  timezone_source?: string | null;
};

/** What the Settings page receives. `timezone` is the stored reminder timezone (null until known). */
export type NotificationSettingsResponse = {
  preferences: NotificationPreferences;
  timezone: StoredTimezone | null;
};

export function isReminderLeadDays(value: unknown): value is ReminderLeadDays {
  return (
    typeof value === "number" &&
    (REMINDER_LEAD_DAY_OPTIONS as readonly number[]).includes(value)
  );
}

export function reminderLeadDaysLabel(days: ReminderLeadDays): string {
  return days === 1 ? "1 day before" : `${days} days before`;
}

/** Reads a stored row (or its absence) safely: only literal `true` is on. */
export function preferencesFromRow(row: UserSettingsRow | null | undefined): NotificationPreferences {
  return {
    occasionReminders: row?.send_occasion_reminders === true,
    reminderLeadDays: isReminderLeadDays(row?.occasion_reminder_lead_days)
      ? row.occasion_reminder_lead_days
      : DEFAULT_REMINDER_LEAD_DAYS,
  };
}

/** The stored timezone, if it is a valid IANA name with a known source. */
export function timezoneFromRow(row: UserSettingsRow | null | undefined): StoredTimezone | null {
  const value = normalizeTimeZone(row?.timezone);
  const source = row?.timezone_source;
  if (!value || (source !== "detected" && source !== "manual")) return null;
  return { value, source };
}

export function settingsResponseFromRow(row: UserSettingsRow | null | undefined): NotificationSettingsResponse {
  return {
    preferences: preferencesFromRow(row),
    timezone: timezoneFromRow(row),
  };
}

export type ParsedPreferencesUpdate =
  | {
      ok: true;
      preferences: NotificationPreferences;
      /** Present only when sent. Omitted means "leave the stored timezone as it is". */
      timezone?: StoredTimezone;
    }
  | { ok: false; status: 400; error: string };

const ALLOWED_KEYS = new Set(["occasionReminders", "reminderLeadDays", "timezone"]);

/**
 * Sent by Settings pages from before the weekly digest and affiliate reports were retired (an open
 * browser tab can outlive a deployment). Accepted when boolean, then ignored: nothing stores them.
 */
const RETIRED_KEYS = new Set(["weeklyDigest", "affiliateReports"]);

/**
 * `{ value, source }` where value is a real IANA timezone and source is "detected" (the browser's
 * own setting, chosen as "Automatic") or "manual" (picked by the person).
 */
export function parseTimezoneInput(input: unknown): StoredTimezone | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { value, source, ...rest } = input as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (source !== "detected" && source !== "manual") return null;
  const zone = normalizeTimeZone(value);
  return zone ? { value: zone, source } : null;
}

/**
 * Validates a save request. Both preferences must be sent explicitly (no partial
 * updates, so nothing can be switched on by omission) and values must have the
 * exact type.
 */
export function parsePreferencesUpdate(body: unknown): ParsedPreferencesUpdate {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Invalid request." };
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (RETIRED_KEYS.has(key) && typeof input[key] === "boolean") continue;
    if (!ALLOWED_KEYS.has(key)) return { ok: false, status: 400, error: "Invalid request." };
  }
  if (typeof input.occasionReminders !== "boolean") {
    return { ok: false, status: 400, error: "Invalid request." };
  }
  if (!isReminderLeadDays(input.reminderLeadDays)) {
    return { ok: false, status: 400, error: "Choose 1, 7 or 14 days for reminders." };
  }
  const preferences: NotificationPreferences = {
    occasionReminders: input.occasionReminders,
    reminderLeadDays: input.reminderLeadDays,
  };
  if ("timezone" in input) {
    const timezone = parseTimezoneInput(input.timezone);
    if (!timezone) return { ok: false, status: 400, error: "Choose a valid time zone." };
    return { ok: true, preferences, timezone };
  }
  return { ok: true, preferences };
}
