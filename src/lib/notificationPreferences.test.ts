import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  parsePreferencesUpdate,
  preferencesFromRow,
  reminderLeadDaysLabel,
  settingsResponseFromRow,
} from "./notificationPreferences";

const OFF = { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 7 };

test("defaults are off with a 7-day lead time", () => {
  assert.deepEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES }, OFF);
  assert.throws(() => {
    (DEFAULT_NOTIFICATION_PREFERENCES as { weeklyDigest: boolean }).weeklyDigest = true;
  });
});

test("a missing row, missing values or nulls read as off", () => {
  assert.deepEqual(preferencesFromRow(null), OFF);
  assert.deepEqual(preferencesFromRow(undefined), OFF);
  assert.deepEqual(preferencesFromRow({}), OFF);
  assert.deepEqual(
    preferencesFromRow({ send_occasion_reminders: null, send_weekly_digest: null, occasion_reminder_lead_days: null }),
    OFF,
  );
});

test("only literal true is on; explicit false stays off", () => {
  assert.deepEqual(
    preferencesFromRow({ send_occasion_reminders: false, send_weekly_digest: false, occasion_reminder_lead_days: 14 }),
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 14 },
  );
  assert.deepEqual(
    preferencesFromRow({ send_occasion_reminders: true, send_weekly_digest: true, occasion_reminder_lead_days: 1 }),
    { occasionReminders: true, weeklyDigest: true, reminderLeadDays: 1 },
  );
  // Truthy non-booleans are not consent.
  const loose = { send_occasion_reminders: "true", send_weekly_digest: 1 } as unknown as Parameters<typeof preferencesFromRow>[0];
  assert.deepEqual(preferencesFromRow(loose), OFF);
});

test("an unsupported stored lead time falls back to 7 days", () => {
  for (const days of [0, 3, 30, -1, 7.5]) {
    assert.equal(preferencesFromRow({ occasion_reminder_lead_days: days }).reminderLeadDays, 7);
  }
});

test("the admin-only flag is returned only to administrators", () => {
  const row = { send_affiliate_reports: true, send_weekly_digest: false };
  assert.equal(settingsResponseFromRow(row, false).admin, null);
  assert.equal("affiliateReports" in settingsResponseFromRow(row, false).preferences, false);
  assert.deepEqual(settingsResponseFromRow(row, true).admin, { affiliateReports: true });
  assert.deepEqual(settingsResponseFromRow(null, true).admin, { affiliateReports: false });
});

test("save requests must state every preference explicitly", () => {
  const valid = { occasionReminders: true, weeklyDigest: false, reminderLeadDays: 14 };
  assert.deepEqual(parsePreferencesUpdate(valid, { isAdmin: false }), {
    ok: true,
    preferences: valid,
  });
  for (const body of [
    null,
    "x",
    [],
    {},
    { weeklyDigest: false, reminderLeadDays: 7 }, // reminders omitted
    { occasionReminders: false, reminderLeadDays: 7 }, // digest omitted
    { occasionReminders: false, weeklyDigest: false }, // lead time omitted
    { occasionReminders: "true", weeklyDigest: false, reminderLeadDays: 7 },
    { occasionReminders: 1, weeklyDigest: false, reminderLeadDays: 7 },
    { occasionReminders: false, weeklyDigest: null, reminderLeadDays: 7 },
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 3 },
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: "7" },
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 7, user_id: "someone-else" },
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 7, send_affiliate_reports: true },
  ]) {
    const result = parsePreferencesUpdate(body, { isAdmin: true });
    assert.equal(result.ok, false, JSON.stringify(body));
    if (!result.ok) assert.equal(result.status, 400);
  }
});

test("changing the lead time never turns reminders on", () => {
  const result = parsePreferencesUpdate(
    { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 1 },
    { isAdmin: false },
  );
  assert.ok(result.ok);
  if (result.ok) assert.equal(result.preferences.occasionReminders, false);
});

test("the admin-only flag is refused for regular users and validated for admins", () => {
  const base = { occasionReminders: false, weeklyDigest: false, reminderLeadDays: 7 };
  assert.deepEqual(parsePreferencesUpdate({ ...base, affiliateReports: true }, { isAdmin: false }), {
    ok: false,
    status: 403,
    error: "Forbidden",
  });
  assert.deepEqual(parsePreferencesUpdate({ ...base, affiliateReports: false }, { isAdmin: false }), {
    ok: false,
    status: 403,
    error: "Forbidden",
  });
  assert.deepEqual(parsePreferencesUpdate({ ...base, affiliateReports: true }, { isAdmin: true }), {
    ok: true,
    preferences: base,
    affiliateReports: true,
  });
  const bad = parsePreferencesUpdate({ ...base, affiliateReports: "yes" }, { isAdmin: true });
  assert.equal(bad.ok, false);
  // An admin who leaves it out does not change it.
  const omitted = parsePreferencesUpdate(base, { isAdmin: true });
  assert.ok(omitted.ok && omitted.affiliateReports === undefined);
});

test("lead time labels", () => {
  assert.equal(reminderLeadDaysLabel(1), "1 day before");
  assert.equal(reminderLeadDaysLabel(7), "7 days before");
  assert.equal(reminderLeadDaysLabel(14), "14 days before");
});
