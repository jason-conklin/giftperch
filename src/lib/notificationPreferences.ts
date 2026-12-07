/**
 * Optional email notification preferences, shared by the Settings page and the
 * server route that stores them.
 *
 * Every optional notification is OFF unless the person deliberately turned it
 * on: a missing row, a missing value, null or anything other than literal
 * `true` reads as off. The reminder lead time is a separate setting and never
 * turns reminders on by itself.
 *
 * Account and security emails (sign-in links, password resets, email changes)
 * are sent by Supabase Auth and are not controlled by anything here.
 */

export const REMINDER_LEAD_DAY_OPTIONS = [1, 7, 14] as const;
export type ReminderLeadDays = (typeof REMINDER_LEAD_DAY_OPTIONS)[number];
export const DEFAULT_REMINDER_LEAD_DAYS: ReminderLeadDays = 7;

export type NotificationPreferences = {
  occasionReminders: boolean;
  weeklyDigest: boolean;
  reminderLeadDays: ReminderLeadDays;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: Readonly<NotificationPreferences> = Object.freeze({
  occasionReminders: false,
  weeklyDigest: false,
  reminderLeadDays: DEFAULT_REMINDER_LEAD_DAYS,
});

/** The stored row, as the server reads it (any field may be missing). */
export type UserSettingsRow = {
  send_occasion_reminders?: boolean | null;
  send_weekly_digest?: boolean | null;
  send_affiliate_reports?: boolean | null;
  occasion_reminder_lead_days?: number | null;
};

/** What the Settings page receives. `admin` is present only for administrators. */
export type NotificationSettingsResponse = {
  preferences: NotificationPreferences;
  admin: { affiliateReports: boolean } | null;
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
    weeklyDigest: row?.send_weekly_digest === true,
    reminderLeadDays: isReminderLeadDays(row?.occasion_reminder_lead_days)
      ? row.occasion_reminder_lead_days
      : DEFAULT_REMINDER_LEAD_DAYS,
  };
}

export function settingsResponseFromRow(
  row: UserSettingsRow | null | undefined,
  isAdmin: boolean,
): NotificationSettingsResponse {
  return {
    preferences: preferencesFromRow(row),
    admin: isAdmin ? { affiliateReports: row?.send_affiliate_reports === true } : null,
  };
}

export type ParsedPreferencesUpdate =
  | {
      ok: true;
      preferences: NotificationPreferences;
      /** Present only when an administrator sent it. */
      affiliateReports?: boolean;
    }
  | { ok: false; status: 400 | 403; error: string };

const ALLOWED_KEYS = new Set(["occasionReminders", "weeklyDigest", "reminderLeadDays", "affiliateReports"]);

/**
 * Validates a save request. Every regular preference must be sent explicitly
 * (no partial updates, so nothing can be switched on by omission), values must
 * have the exact type, and the admin-only flag is refused for anyone else.
 */
export function parsePreferencesUpdate(body: unknown, { isAdmin }: { isAdmin: boolean }): ParsedPreferencesUpdate {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Invalid request." };
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEYS.has(key)) return { ok: false, status: 400, error: "Invalid request." };
  }
  if (typeof input.occasionReminders !== "boolean" || typeof input.weeklyDigest !== "boolean") {
    return { ok: false, status: 400, error: "Invalid request." };
  }
  if (!isReminderLeadDays(input.reminderLeadDays)) {
    return { ok: false, status: 400, error: "Choose 1, 7 or 14 days for reminders." };
  }
  const preferences: NotificationPreferences = {
    occasionReminders: input.occasionReminders,
    weeklyDigest: input.weeklyDigest,
    reminderLeadDays: input.reminderLeadDays,
  };
  if ("affiliateReports" in input) {
    if (!isAdmin) return { ok: false, status: 403, error: "Forbidden" };
    if (typeof input.affiliateReports !== "boolean") {
      return { ok: false, status: 400, error: "Invalid request." };
    }
    return { ok: true, preferences, affiliateReports: input.affiliateReports };
  }
  return { ok: true, preferences };
}
