import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  parsePreferencesUpdate,
  preferencesFromRow,
  reminderLeadDaysLabel,
  settingsResponseFromRow,
  type UserSettingsRow,
} from "./notificationPreferences";

const OFF = { occasionReminders: false, reminderLeadDays: 7 };

test("defaults are off with a 7-day lead time", () => {
  assert.deepEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES }, OFF);
  assert.throws(() => {
    (DEFAULT_NOTIFICATION_PREFERENCES as { occasionReminders: boolean }).occasionReminders = true;
  });
});

test("a missing row, missing values or nulls read as off", () => {
  assert.deepEqual(preferencesFromRow(null), OFF);
  assert.deepEqual(preferencesFromRow(undefined), OFF);
  assert.deepEqual(preferencesFromRow({}), OFF);
  assert.deepEqual(preferencesFromRow({ send_occasion_reminders: null, occasion_reminder_lead_days: null }), OFF);
});

test("only literal true is on; explicit false stays off", () => {
  assert.deepEqual(preferencesFromRow({ send_occasion_reminders: false, occasion_reminder_lead_days: 14 }), {
    occasionReminders: false,
    reminderLeadDays: 14,
  });
  assert.deepEqual(preferencesFromRow({ send_occasion_reminders: true, occasion_reminder_lead_days: 1 }), {
    occasionReminders: true,
    reminderLeadDays: 1,
  });
  // Truthy non-booleans are not consent.
  const loose = { send_occasion_reminders: "true" } as unknown as UserSettingsRow;
  assert.deepEqual(preferencesFromRow(loose), OFF);
});

test("an unsupported stored lead time falls back to 7 days", () => {
  for (const days of [0, 3, 30, -1, 7.5]) {
    assert.equal(preferencesFromRow({ occasion_reminder_lead_days: days }).reminderLeadDays, 7);
  }
});

test("the response carries only reminder preferences and the timezone", () => {
  // Retired columns in a stored row are never surfaced, whatever they hold.
  const legacy = { send_weekly_digest: true, send_affiliate_reports: true, send_occasion_reminders: false } as UserSettingsRow;
  const response = settingsResponseFromRow(legacy);
  assert.deepEqual(Object.keys(response).sort(), ["preferences", "timezone"]);
  assert.deepEqual(response.preferences, OFF);
  assert.equal(response.timezone, null);
});

test("save requests must state every preference explicitly", () => {
  const valid = { occasionReminders: true, reminderLeadDays: 14 };
  assert.deepEqual(parsePreferencesUpdate(valid), { ok: true, preferences: valid });
  for (const body of [
    null,
    "x",
    [],
    {},
    { reminderLeadDays: 7 }, // reminders omitted
    { occasionReminders: false }, // lead time omitted
    { occasionReminders: "true", reminderLeadDays: 7 },
    { occasionReminders: 1, reminderLeadDays: 7 },
    { occasionReminders: false, reminderLeadDays: 3 },
    { occasionReminders: false, reminderLeadDays: "7" },
    { occasionReminders: false, reminderLeadDays: 7, user_id: "someone-else" },
    { occasionReminders: false, reminderLeadDays: 7, send_affiliate_reports: true },
    { occasionReminders: false, reminderLeadDays: 7, send_weekly_digest: true },
    { occasionReminders: false, reminderLeadDays: 7, weeklyDigest: null }, // retired key, wrong type
    { occasionReminders: false, reminderLeadDays: 7, affiliateReports: "yes" },
  ]) {
    const result = parsePreferencesUpdate(body);
    assert.equal(result.ok, false, JSON.stringify(body));
    if (!result.ok) assert.equal(result.status, 400);
  }
});

test("settings pages from before the retirement can still save, and their retired values are ignored", () => {
  const oldPage = { occasionReminders: true, weeklyDigest: true, reminderLeadDays: 7, affiliateReports: true };
  assert.deepEqual(parsePreferencesUpdate(oldPage), {
    ok: true,
    preferences: { occasionReminders: true, reminderLeadDays: 7 },
  });
});

test("changing the lead time never turns reminders on", () => {
  const result = parsePreferencesUpdate({ occasionReminders: false, reminderLeadDays: 1 });
  assert.ok(result.ok);
  if (result.ok) assert.equal(result.preferences.occasionReminders, false);
});

test("lead time labels", () => {
  assert.equal(reminderLeadDaysLabel(1), "1 day before");
  assert.equal(reminderLeadDaysLabel(7), "7 days before");
  assert.equal(reminderLeadDaysLabel(14), "14 days before");
});
