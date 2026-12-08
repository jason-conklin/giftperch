import { createUnsubscribeToken, hashUnsubscribeToken } from "./unsubscribeToken";
import assert from "node:assert/strict";
import test from "node:test";
import { occasionSources, type OccasionSource } from "../../lib/occasions/occurrences";
import { normalizeTimeZone, timeZoneLabel } from "../../lib/timezone";
import { parsePreferencesUpdate, parseTimezoneInput, settingsResponseFromRow } from "../../lib/notificationPreferences";
import { renderNotificationEmail, type NotificationEmailContent } from "./emailLayout";
import {
  cleanText,
  createOccasionReminderComposer,
  evaluateReminder,
  formatOccasionDate,
  greetingFirstName,
  occasionReminderContent,
  occasionReminderDedupeKey,
  queueDueOccasionReminders,
  reminderWindow,
  type OccasionData,
  type OccasionReminderQueue,
  type OccasionSnapshot,
  type ReminderSettings,
  type UserOccasions,
} from "./occasionReminders";
import type { Claim, DeliveryScope, NotificationStore, QuotaState, Reservation } from "./store";
import { runDry, runLive, type Composer } from "./worker";
import { localDate, localParts, zonedTimeToUtc } from "./zonedTime";

const NY = "America/New_York";
const SITE = "https://www.giftperch.com";
const at = (iso: string) => new Date(iso);
const birthday = (date: string, id = "r1", name = "Sarah"): OccasionSource =>
  occasionSources([{ id, name, birthday: date }], [])[0];

// ---------------------------------------------------------------------------
// Timezones
// ---------------------------------------------------------------------------

test("timezones are validated against the runtime's IANA database, never defaulted", () => {
  assert.equal(normalizeTimeZone("America/New_York"), "America/New_York");
  assert.equal(normalizeTimeZone("america/new_york"), "America/New_York");
  assert.equal(normalizeTimeZone("Europe/London"), "Europe/London");
  assert.equal(normalizeTimeZone("Asia/Kolkata") !== null, true);
  assert.equal(normalizeTimeZone("UTC"), "UTC");
  for (const bad of ["Mars/Olympus_Mons", "../etc/passwd", "America/New York", "", " ", "x".repeat(65), 5, null, undefined, {}, "America/New_York;drop"]) {
    assert.equal(normalizeTimeZone(bad), null, String(bad));
  }
  assert.equal(timeZoneLabel("America/Port_of_Spain"), "America / Port of Spain");
});

test("wall-clock conversion handles daylight saving time in both hemispheres", () => {
  // New York: EST (UTC-5) until 14 March 2027, EDT (UTC-4) after; back to EST on 7 November.
  assert.equal(zonedTimeToUtc("2027-03-13", 9, 0, NY).toISOString(), "2027-03-13T14:00:00.000Z");
  assert.equal(zonedTimeToUtc("2027-03-14", 9, 0, NY).toISOString(), "2027-03-14T13:00:00.000Z");
  assert.equal(zonedTimeToUtc("2027-11-07", 9, 0, NY).toISOString(), "2027-11-07T14:00:00.000Z");
  // 02:30 doesn't exist on the spring-forward day: the moment just after the gap.
  assert.equal(zonedTimeToUtc("2027-03-14", 2, 30, NY).toISOString(), "2027-03-14T07:30:00.000Z");
  // 01:30 happens twice on the fall-back day: the earlier one.
  assert.equal(zonedTimeToUtc("2027-11-07", 1, 30, NY).toISOString(), "2027-11-07T05:30:00.000Z");
  // Sydney: AEDT (UTC+11) in January, AEST (UTC+10) in July.
  assert.equal(zonedTimeToUtc("2027-01-10", 9, 0, "Australia/Sydney").toISOString(), "2027-01-09T22:00:00.000Z");
  assert.equal(zonedTimeToUtc("2027-07-10", 9, 0, "Australia/Sydney").toISOString(), "2027-07-09T23:00:00.000Z");
  // Half-hour and +14 offsets.
  assert.equal(zonedTimeToUtc("2027-01-10", 9, 0, "Asia/Kolkata").toISOString(), "2027-01-10T03:30:00.000Z");
  assert.equal(zonedTimeToUtc("2027-01-01", 9, 0, "Pacific/Kiritimati").toISOString(), "2026-12-31T19:00:00.000Z");
  // The local date of an instant depends on the zone.
  assert.equal(localDate(at("2026-12-31T23:30:00Z"), NY), "2026-12-31");
  assert.equal(localDate(at("2026-12-31T23:30:00Z"), "Pacific/Kiritimati"), "2027-01-01");
  assert.equal(localParts(at("2027-03-14T13:00:00Z"), NY).hour, 9);
});

// ---------------------------------------------------------------------------
// When a reminder is due
// ---------------------------------------------------------------------------

const optedIn = at("2026-01-01T00:00:00Z");
const evalAt = (source: OccasionSource, now: string, leadDays: 1 | 7 | 14 = 7, zone = NY, opted: Date | null = optedIn) =>
  evaluateReminder(source, { now: at(now), timeZone: zone, leadDays, optedInAt: opted });

test("7-day reminders are due from 9 AM local on the reminder day, with a 2-day catch-up", () => {
  const sarah = birthday("1990-12-14");
  assert.equal(evalAt(sarah, "2026-12-07T13:59:00Z").status, "not_yet"); // 8:59 EST
  const due = evalAt(sarah, "2026-12-07T14:00:00Z");
  assert.equal(due.status, "due");
  assert.equal(due.status === "due" && due.daysRemaining, 7);
  assert.equal(due.status === "due" && due.window.occurrenceDate, "2026-12-14");
  assert.equal(due.status === "due" && due.window.scheduledFor.toISOString(), "2026-12-07T14:00:00.000Z");
  const late = evalAt(sarah, "2026-12-09T22:00:00Z"); // two days late
  assert.equal(late.status === "due" && late.daysRemaining, 5);
  assert.equal(evalAt(sarah, "2026-12-10T05:00:00Z").status, "missed"); // midnight local, 3 days late
});

test("1-day reminders are due the day before and never on the day itself", () => {
  const sarah = birthday("1990-12-14");
  const due = evalAt(sarah, "2026-12-13T14:00:00Z", 1);
  assert.equal(due.status === "due" && due.daysRemaining, 1);
  assert.equal(evalAt(sarah, "2026-12-14T04:59:00Z", 1).status, "due"); // 23:59 local the day before
  // On the birthday itself the next occurrence is next year's: nothing is due.
  assert.equal(evalAt(sarah, "2026-12-14T05:00:00Z", 1).status, "not_yet");
});

test("14-day reminders allow 3 days of catch-up", () => {
  const sarah = birthday("1990-12-21");
  assert.equal(evalAt(sarah, "2026-12-07T14:00:00Z", 14).status, "due");
  const late = evalAt(sarah, "2026-12-10T20:00:00Z", 14);
  assert.equal(late.status === "due" && late.daysRemaining, 11);
  assert.equal(evalAt(sarah, "2026-12-11T05:00:00Z", 14).status, "missed");
});

test("no backlog for new opt-ins: a reminder time before the opt-in is skipped", () => {
  const sarah = birthday("1990-12-14");
  assert.equal(evalAt(sarah, "2026-12-08T15:00:00Z", 7, NY, at("2026-12-08T12:00:00Z")).status, "before_opt_in");
  assert.equal(evalAt(sarah, "2026-12-08T15:00:00Z", 7, NY, null).status, "before_opt_in");
  assert.equal(evalAt(sarah, "2026-12-08T15:00:00Z", 7, NY, at("2026-12-07T13:00:00Z")).status, "due");
});

test("year boundaries, leap days, one-time occasions and DST are handled", () => {
  const newYear = birthday("1980-01-03");
  const due = evalAt(newYear, "2026-12-27T14:00:00Z");
  assert.equal(due.status === "due" && due.window.occurrenceDate, "2027-01-03");
  assert.equal(formatOccasionDate("2027-01-03", "2026-12-27"), "Sunday, January 3, 2027");
  assert.equal(formatOccasionDate("2026-12-14", "2026-12-07"), "Monday, December 14");

  const leapling = birthday("2000-02-29");
  const leap = evalAt(leapling, "2027-02-21T14:00:00Z");
  assert.equal(leap.status === "due" && leap.window.occurrenceDate, "2027-02-28");

  const [once] = occasionSources(
    [{ id: "r1", name: "Sarah", birthday: null }],
    [{ id: "e1", recipient_id: "r1", label: "Graduation", event_type: "graduation", event_date: "2026-06-01", occurs_every_year: false }],
  );
  assert.equal(evalAt(once, "2026-12-07T14:00:00Z").status, "no_upcoming");

  // Reminder day just after the spring-forward change: 9 AM EDT is 13:00 UTC.
  const spring = birthday("1990-03-21");
  assert.equal(reminderWindow("2027-03-21", 7, NY).scheduledFor.toISOString(), "2027-03-14T13:00:00.000Z");
  assert.equal(evalAt(spring, "2027-03-14T13:30:00Z").status, "due");
  // Same occasion for someone in Sydney: their own 9 AM.
  assert.equal(reminderWindow("2027-03-21", 7, "Australia/Sydney").scheduledFor.toISOString(), "2027-03-13T22:00:00.000Z");
});

test("the reminder window never reaches the occasion day", () => {
  const window = reminderWindow("2026-12-14", 1, NY);
  assert.equal(window.expiresAt.toISOString(), "2026-12-14T05:00:00.000Z");
  const week = reminderWindow("2026-12-14", 7, NY);
  assert.equal(week.expiresAt.toISOString(), "2026-12-10T05:00:00.000Z");
});

// ---------------------------------------------------------------------------
// Queueing
// ---------------------------------------------------------------------------

class FakeData implements OccasionData {
  users: ReminderSettings[] = [];
  data = new Map<string, UserOccasions>();
  snapshots = new Map<string, OccasionSnapshot>();
  firstAttempts = new Map<string, Date>();
  supersededIds = new Set<string>();
  names = new Map<string, string | null>();
  occasionCalls = 0;
  async optedInUsers() {
    return this.users;
  }
  async settings(userId: string) {
    return this.users.find((user) => user.userId === userId) ?? null;
  }
  async occasions(userIds: string[]) {
    this.occasionCalls += 1;
    return new Map(userIds.map((id) => [id, this.data.get(id) ?? { recipients: [], events: [] }]));
  }
  async snapshot(deliveryId: string) {
    return this.snapshots.get(deliveryId) ?? null;
  }
  async firstAttemptAt(deliveryId: string) {
    return this.firstAttempts.get(deliveryId) ?? null;
  }
  async superseded(deliveryId: string) {
    return this.supersededIds.has(deliveryId);
  }
  async greetingName(userId: string) {
    return this.names.get(userId) ?? null;
  }
}

class FakeQueue implements OccasionReminderQueue {
  calls: { userId: string; key: string; occurrence: string; lead: number }[] = [];
  seen = new Set<string>();
  async enqueue({ userId, source, window }: Parameters<OccasionReminderQueue["enqueue"]>[0]) {
    const key = `${userId}:${source.key}:${window.occurrenceDate}`;
    this.calls.push({ userId, key, occurrence: window.occurrenceDate, lead: window.leadDays });
    if (this.seen.has(key)) return "duplicate" as const;
    this.seen.add(key);
    return "queued" as const;
  }
}

const user = (userId: string, overrides: Partial<ReminderSettings> = {}): ReminderSettings => ({
  userId,
  leadDays: 7,
  optedInAt: optedIn,
  consenting: true,
  timeZone: NY,
  ...overrides,
});

test("queueing: every due occasion for every recipient, once; people without a timezone are skipped", async () => {
  const data = new FakeData();
  data.users = [user("u1"), user("u2", { timeZone: null }), user("u3", { consenting: false }), user("u4", { leadDays: 1 })];
  data.data.set("u1", {
    recipients: [
      { id: "r1", name: "Sarah", birthday: "1990-12-14" },
      { id: "r2", name: "Leo", birthday: "1985-12-14" }, // same day, different recipient
      { id: "r3", name: "Ana", birthday: "1985-05-01" }, // not due
    ],
    events: [
      { id: "e1", recipient_id: "r1", label: "Graduation", event_type: "graduation", event_date: "2026-12-14", occurs_every_year: false }, // same day, same recipient
      { id: "e2", recipient_id: "r1", label: "Sarah birthday", event_type: "birthday", event_date: "1990-12-14", occurs_every_year: true }, // duplicate of r1's birthday
    ],
  });
  data.data.set("u2", { recipients: [{ id: "r9", name: "X", birthday: "1990-12-14" }], events: [] });
  data.data.set("u4", { recipients: [{ id: "r8", name: "Y", birthday: "1990-12-14" }], events: [] });
  const queue = new FakeQueue();
  const now = at("2026-12-07T15:00:00Z");

  const dry = await queueDueOccasionReminders({ data, queue: null, now });
  assert.equal(dry.due, 3);
  assert.equal(queue.calls.length, 0, "dry runs queue nothing");

  const counts = await queueDueOccasionReminders({ data, queue, now });
  assert.equal(counts.users_opted_in, 3);
  assert.equal(counts.users_without_timezone, 1);
  assert.equal(counts.queued, 3);
  assert.deepEqual(queue.calls.map((call) => call.key).sort(), ["u1:birthday:r1:2026-12-14", "u1:birthday:r2:2026-12-14", "u1:event:e1:2026-12-14"]);

  // A later run the same day finds the same occurrences and queues nothing new.
  const again = await queueDueOccasionReminders({ data, queue, now: at("2026-12-07T20:00:00Z") });
  assert.equal(again.duplicate, 3);
  assert.equal(again.queued ?? 0, 0);
});

test("dry run: due reminders are split into already queued and not yet queued, read-only", async () => {
  const data = new FakeData();
  data.users = [user("u1")];
  data.data.set("u1", {
    recipients: [
      { id: "r1", name: "Sarah", birthday: "1990-12-14" },
      { id: "r2", name: "Leo", birthday: "1985-12-14" },
    ],
    events: [],
  });
  const asked: string[][] = [];
  const existingKeys = async (keys: string[]) => {
    asked.push(keys);
    return new Set(["occasion_reminder:u1:b:r1:2026-12-14"]);
  };
  const counts = await queueDueOccasionReminders({ data, queue: null, now: at("2026-12-07T15:00:00Z"), existingKeys });
  assert.equal(counts.due, 2);
  assert.equal(counts.due_already_queued, 1);
  assert.equal(counts.due_not_yet_queued, 1);
  assert.deepEqual(asked, [["occasion_reminder:u1:b:r1:2026-12-14", "occasion_reminder:u1:b:r2:2026-12-14"]]);
  // Same format as the database's dedupe key (notification_enqueue_occasion_reminder).
  assert.equal(
    occasionReminderDedupeKey("u1", { sourceType: "event", sourceId: "e1" }, "2026-12-14"),
    "occasion_reminder:u1:e:e1:2026-12-14",
  );
  // A live run never asks: the database decides duplicates itself.
  const queue = new FakeQueue();
  asked.length = 0;
  await queueDueOccasionReminders({ data, queue, now: at("2026-12-07T15:00:00Z"), existingKeys });
  assert.equal(asked.length, 0);
});

test("controlled test: candidate selection keeps only allow-listed accounts; an unknown scope selects nobody", async () => {
  const data = new FakeData();
  data.users = [user("test1"), user("real1"), user("real2")];
  for (const id of ["test1", "real1", "real2"]) {
    data.data.set(id, { recipients: [{ id: `r-${id}`, name: "Sam", birthday: "1990-12-14" }], events: [] });
  }
  const now = at("2026-12-07T15:00:00Z");
  const queue = new FakeQueue();
  const scoped = await queueDueOccasionReminders({ data, queue, now, scope: { mode: "test_only", userIds: new Set(["test1"]) } });
  assert.equal(scoped.queued, 1);
  assert.equal(scoped.users_outside_test_scope, 2);
  assert.deepEqual(queue.calls.map((call) => call.key), ["test1:birthday:r-test1:2026-12-14"]);
  const nobody = await queueDueOccasionReminders({ data, queue: new FakeQueue(), now, scope: { mode: "unknown" } });
  assert.equal(nobody.due ?? 0, 0);
  assert.equal(nobody.users_outside_test_scope, 3);
  const empty = await queueDueOccasionReminders({ data, queue: new FakeQueue(), now, scope: { mode: "test_only", userIds: new Set() } });
  assert.equal(empty.due ?? 0, 0);
  const everyone = await queueDueOccasionReminders({ data, queue: new FakeQueue(), now, scope: { mode: "all" } });
  assert.equal(everyone.due, 3);
});

test("queueing: changing the lead time can't create a second reminder for the same occurrence", async () => {
  const data = new FakeData();
  data.users = [user("u1", { leadDays: 7 })];
  data.data.set("u1", { recipients: [{ id: "r1", name: "Sarah", birthday: "1990-12-14" }], events: [] });
  const queue = new FakeQueue();
  await queueDueOccasionReminders({ data, queue, now: at("2026-12-07T15:00:00Z") });
  data.users = [user("u1", { leadDays: 1 })];
  const later = await queueDueOccasionReminders({ data, queue, now: at("2026-12-13T15:00:00Z") });
  assert.equal(later.duplicate, 1);
  assert.equal(queue.seen.size, 1);
});

// ---------------------------------------------------------------------------
// Composing (re-validation immediately before sending)
// ---------------------------------------------------------------------------

const DELIVERY = "6f1c2c4e-1f53-4b5e-9a7a-2f6d4c8b9e01";
const reminderClaim = (overrides: Partial<Claim> = {}): Claim => ({
  deliveryId: DELIVERY,
  claimToken: "t",
  kind: "occasion_reminder",
  userId: "u1",
  attemptCount: 0,
  retryingAmbiguous: false,
  ...overrides,
});

function composerFixture(now = "2026-12-07T15:00:00Z") {
  const data = new FakeData();
  data.users = [user("u1")];
  data.data.set("u1", { recipients: [{ id: "11111111-1111-4111-8111-111111111111", name: "Sarah", birthday: "1990-12-14" }], events: [] });
  data.snapshots.set(DELIVERY, {
    deliveryId: DELIVERY,
    userId: "u1",
    sourceType: "birthday",
    sourceId: "11111111-1111-4111-8111-111111111111",
    recipientId: "11111111-1111-4111-8111-111111111111",
    occurrenceDate: "2026-12-14",
    leadDays: 7,
  });
  data.names.set("u1", "Jordan Lee");
  let clock = at(now);
  const composer = createOccasionReminderComposer({ data, siteUrl: SITE, now: () => clock });
  return { data, composer, setNow: (iso: string) => (clock = at(iso)) };
}

const asContent = (value: unknown) => {
  assert.ok(value && typeof value === "object" && "subject" in value, JSON.stringify(value));
  return value as NotificationEmailContent;
};

test("composer: a valid birthday reminder", async () => {
  const { composer } = composerFixture();
  const content = asContent(await composer({ claim: reminderClaim() }));
  assert.equal(content.subject, "Sarah’s birthday is in 7 days! \u{1F381}");
  assert.equal(content.heading, "Sarah’s birthday is in 7 days");
  assert.equal(content.paragraphs[0], "Hi Jordan,");
  assert.match(content.paragraphs[1], /Monday, December 14, just 7 days away/);
  assert.equal(content.paragraphs[2], "You can see this occasion, and everything you've saved for Sarah, in GiftPerch.");
  assert.equal(content.button?.label, "View upcoming occasions");
  assert.equal(content.button?.url, `${SITE}/occasions`);
  assert.doesNotMatch(JSON.stringify(content), /gift ideas|recommend|amazon|awin|shop|buy|deal|offer|\/gifts/i);
});

test("composer: stale reminders are skipped, never sent", async () => {
  {
    const { data, composer } = composerFixture();
    data.users = [user("u1", { consenting: false })];
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "consent_revoked" });
  }
  {
    const { data, composer } = composerFixture();
    data.users = [];
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "consent_revoked" });
  }
  {
    const { data, composer } = composerFixture();
    data.users = [user("u1", { timeZone: null })];
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "no_timezone" });
  }
  {
    const { data, composer } = composerFixture();
    data.data.set("u1", { recipients: [], events: [] }); // recipient deleted
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "occasion_removed" });
  }
  {
    const { data, composer } = composerFixture();
    data.data.get("u1")!.recipients[0].birthday = "1990-12-16"; // date edited
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "occasion_changed" });
  }
  {
    // Reminded about this occasion (another date) during this reminder's lead window, e.g. the date
    // was edited, reminded, and edited back while this one waited.
    const { data, composer } = composerFixture();
    data.supersededIds.add(reminderClaim().deliveryId);
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "recently_reminded" });
  }
  {
    const { composer, setNow } = composerFixture();
    setNow("2026-12-14T15:00:00Z"); // the occasion day
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "occasion_passed" });
  }
  {
    const { data, composer } = composerFixture();
    data.snapshots.clear();
    assert.deepEqual(await composer({ claim: reminderClaim() }), { skip: "occasion_snapshot_missing" });
  }
  {
    const { composer } = composerFixture();
    assert.deepEqual(await composer({ claim: reminderClaim({ userId: "someone-else" }) }), { skip: "occasion_snapshot_missing" });
  }
});

test("composer: a shortened lead time moves the reminder instead of sending it early", async () => {
  const { data, composer } = composerFixture();
  data.users = [user("u1", { leadDays: 1 })];
  const result = await composer({ claim: reminderClaim() });
  assert.ok("defer" in result);
  assert.equal(result.defer.reason, "lead_time_shortened");
  assert.equal(result.defer.leadDays, 1);
  assert.equal(result.defer.scheduledFor.toISOString(), "2026-12-13T14:00:00.000Z");
  assert.equal(result.defer.expiresAt.toISOString(), "2026-12-14T05:00:00.000Z");
  // A longer lead time than the days left: still sent (it was due under the earlier preference).
  data.users = [user("u1", { leadDays: 14 })];
  asContent(await composer({ claim: reminderClaim() }));
});

test("composer: a retry after an ambiguous attempt produces the identical email", async () => {
  const { data, composer, setNow } = composerFixture();
  const first = asContent(await composer({ claim: reminderClaim() }));
  data.firstAttempts.set(DELIVERY, at("2026-12-07T15:00:00Z"));
  setNow("2026-12-08T10:00:00Z"); // next local day
  data.users = [user("u1", { leadDays: 1 })]; // even after a preference change
  const retry = asContent(await composer({ claim: reminderClaim({ retryingAmbiguous: true, attemptCount: 1 }) }));
  assert.deepEqual(retry, first);
});

test("content: custom occasions, 1-day wording, missing names and fallbacks", () => {
  const [graduation] = occasionSources(
    [{ id: "r1", name: "Sarah", birthday: null }],
    [{ id: "e1", recipient_id: "r1", label: "Graduation party", event_type: "graduation", event_date: "2026-12-14", occurs_every_year: false }],
  );
  const base = { occurrenceDate: "2026-12-14", todayLocal: "2026-12-13", leadDays: 1 as const, siteUrl: SITE };
  const custom = occasionReminderContent({ ...base, source: graduation, daysRemaining: 1, greetingName: null });
  assert.equal(custom.subject, "Graduation party for Sarah is tomorrow! \u{1F381}");
  assert.equal(custom.paragraphs[0], "Hi there,");
  assert.match(custom.paragraphs[1], /coming up on Monday, December 14, which is tomorrow\./);

  const named = { ...graduation, label: "Sarah's graduation" };
  assert.equal(occasionReminderContent({ ...base, source: named, daysRemaining: 1, greetingName: null }).subject, "Sarah's graduation is tomorrow! \u{1F381}");

  const unnamed = { ...graduation, label: null, recipientName: "  " };
  const fallback = occasionReminderContent({ ...base, source: unnamed, daysRemaining: 1, greetingName: "jordan@example.com" });
  assert.equal(fallback.subject, "An upcoming occasion is tomorrow! \u{1F381}");
  assert.equal(fallback.paragraphs[0], "Hi there,");
  assert.equal(fallback.paragraphs[2], "You can see this occasion, and everything you've saved for it, in GiftPerch.");

  const james = occasionReminderContent({ ...base, source: birthday("1990-12-14", "r2", "James"), daysRemaining: 7, leadDays: 7, greetingName: "Ana" });
  assert.equal(james.subject, "James’ birthday is in 7 days! \u{1F381}");
});

test("content: user-entered text can't inject markup, headers or misleading characters", () => {
  const source = birthday("1990-12-14", "r1", '<img src=x onerror=alert(1)>\r\nBcc: x@example.test\u202e');
  const content = occasionReminderContent({ source, occurrenceDate: "2026-12-14", daysRemaining: 7, todayLocal: "2026-12-07", leadDays: 7, greetingName: "<b>Jo</b>", siteUrl: SITE });
  assert.ok(!/[\r\n\u202e]/.test(content.subject));
  const email = renderNotificationEmail(content, { siteUrl: SITE, preferencesUrl: `${SITE}/settings#notifications`, unsubscribeUrl: `${SITE}/unsubscribe?token=abc` });
  assert.ok(!email.html.includes("<img src=x"));
  assert.ok(email.html.includes("&lt;img src=x"));
  assert.ok(!email.html.includes("<b>Jo</b>"));
  // The only image is the hosted logo: no tracking pixels.
  assert.deepEqual(email.html.match(/<img [^>]*src="([^"]+)"/g)?.length, 1);
  assert.ok(email.html.includes(`${SITE}/email/giftperch-logo-192.png`));
  for (const href of email.html.match(/href="([^"]+)"/g) ?? []) assert.match(href, /^href="https:\/\/www\.giftperch\.com\//);
  assert.ok(!/utm_|pixel|track/i.test(email.html));
  assert.ok(email.text.includes(`View upcoming occasions: ${SITE}/occasions`));
  assert.equal(cleanText("a\u200bb\u2066c", 10), "a b c");
  assert.equal(cleanText("x".repeat(50), 10), `${"x".repeat(9)}…`);
  assert.equal(greetingFirstName("  Jordan   Lee "), "Jordan");
  assert.equal(greetingFirstName("https://evil.example"), null);
});

// ---------------------------------------------------------------------------
// Worker integration (fakes)
// ---------------------------------------------------------------------------

class MiniStore implements NotificationStore {
  claims: Claim[] = [];
  released: { skipReason?: string }[] = [];
  rescheduled: unknown[] = [];
  reserved = 0;
  controlsValue: Record<string, unknown> | null = null;
  async createRun() {
    return "run-1";
  }
  async finishRun() {}
  async clock() {
    return new Date();
  }
  async recover() {
    return {};
  }
  async claimNext() {
    return this.claims.shift() ?? null;
  }
  async reserve(): Promise<Reservation> {
    this.reserved += 1;
    return { decision: "reserved", attemptNumber: 1, attemptId: 1, reservedAt: new Date(), dailyRemaining: 10, monthlyRemaining: 10 };
  }
  async recordResult() {}
  async releaseClaim(_claim: Claim, options: { skipReason?: string }) {
    this.released.push(options);
  }
  async rescheduleClaim(_claim: Claim, when: unknown) {
    this.rescheduled.push(when);
    return "rescheduled" as const;
  }
  async quotaState(): Promise<QuotaState> {
    return { usageOk: true, usageProblem: null, oursToday: 0, oursMonth: 0, inFlightToday: 0, inFlightMonth: 0, unconfirmedToday: 0, unconfirmedMonth: 0, dailyRemaining: 40, monthlyRemaining: 1500, remaining: 40 };
  }
  scope: DeliveryScope = { mode: "all" };
  /** The secret the deliveries were queued with (the worker's config uses the same one). */
  queuedWithSecret = "s".repeat(40);
  async unsubscribeTokenHash(deliveryId: string) {
    return hashUnsubscribeToken(createUnsubscribeToken(this.queuedWithSecret, deliveryId));
  }
  async deliveryScope() {
    return this.scope;
  }
  async controls() {
    return this.controlsValue as never;
  }
  async dueSummary() {
    return [];
  }
}

const liveOptions = (store: MiniStore, composer: Composer, producer?: () => Promise<Record<string, number>>, sent: string[] = []) => ({
  config: {
    mode: "live" as const,
    apiKey: "re_unit_test_sending_key_0000",
    usageApiKey: "re_unit_test_usage_key_00000",
    apiBaseUrl: "http://127.0.0.1:9",
    from: "GiftPerch <notifications@mail.giftperch.com>",
    siteUrl: SITE,
    unsubscribeSecret: "s".repeat(40),
  },
  liveRequested: true,
  nodeEnv: "test",
  store,
  sender: {
    async confirmSendingOnly() {
      return "restricted" as const;
    },
    async send(payload: { subject: string }) {
      sent.push(payload.subject);
      return { kind: "accepted" as const, messageId: "m1", httpStatus: 200, usage: null };
    },
  },
  usageReader: {
    async readUsage() {
      return { code: "ok", httpStatus: 200, usage: { dailyUsed: 5, monthlyUsed: 5, dailyLimit: 100, monthlyLimit: 3000, dailyResetsAt: new Date(), monthlyResetsAt: new Date() } };
    },
  },
  directory: {
    async lookup() {
      return { email: "u1@example.test", emailConfirmed: true };
    },
  },
  composers: { occasion_reminder: composer },
  producers: producer ? { occasion_reminder: producer } : undefined,
  kinds: ["occasion_reminder" as const],
  maxSends: 40,
});

const ON = { sending_enabled: true, occasion_reminders_enabled: true };

test("worker: reminders are queued only while both switches are on", async () => {
  for (const [controls, expected] of [
    [null, 0],
    [{ ...ON, sending_enabled: false }, 0],
    [{ ...ON, occasion_reminders_enabled: false }, 0],
    [ON, 1],
  ] as const) {
    const store = new MiniStore();
    store.controlsValue = controls;
    let produced = 0;
    const composer: Composer = async () => ({ skip: "x" });
    await runLive(liveOptions(store, composer, async () => {
      produced += 1;
      return { queued: 0 };
    }));
    assert.equal(produced, expected);
  }
});

test("worker: a deferred reminder is rescheduled, not sent or closed", async () => {
  const store = new MiniStore();
  store.controlsValue = ON;
  store.claims = [reminderClaim()];
  const sent: string[] = [];
  const when = { scheduledFor: at("2026-12-13T14:00:00Z"), expiresAt: at("2026-12-14T05:00:00Z"), leadDays: 1, reason: "lead_time_shortened" };
  const report = await runLive(liveOptions(store, async () => ({ defer: when }), undefined, sent));
  assert.equal(sent.length, 0);
  assert.equal(store.reserved, 0);
  assert.equal(store.released.length, 0);
  assert.deepEqual(store.rescheduled, [when]);
  assert.equal(report.counts.deferred_lead_time_shortened, 1);
});

test("worker: a composed reminder goes through the normal reservation and send path", async () => {
  const { composer } = composerFixture();
  const store = new MiniStore();
  store.controlsValue = ON;
  store.claims = [reminderClaim()];
  const sent: string[] = [];
  const report = await runLive(liveOptions(store, composer, async () => ({ queued: 1 }), sent));
  assert.deepEqual(sent, ["Sarah’s birthday is in 7 days! \u{1F381}"]);
  assert.equal(store.reserved, 1);
  assert.equal(report.counts.queue_occasion_reminder_queued, 1);
  assert.equal(report.counts.sent, 1);
});

test("dry run: previews what would be queued and writes nothing", async () => {
  const store = new MiniStore();
  const writes: boolean[] = [];
  const report = await runDry({
    store,
    usageReader: null,
    kinds: ["occasion_reminder"],
    producers: {
      occasion_reminder: async ({ write }) => {
        writes.push(write);
        return { due: 2 };
      },
    },
  });
  assert.deepEqual(writes, [false]);
  assert.equal(report.counts.would_queue_occasion_reminder_due, 2);
  assert.equal(store.reserved, 0);
});

// ---------------------------------------------------------------------------
// Settings API parsing
// ---------------------------------------------------------------------------

test("settings: timezone is optional, validated, and never enables anything", () => {
  const base = { occasionReminders: false, reminderLeadDays: 7 };
  const parsed = parsePreferencesUpdate({ ...base, timezone: { value: "Europe/London", source: "manual" } });
  assert.deepEqual(parsed, { ok: true, preferences: base, timezone: { value: "Europe/London", source: "manual" } });
  assert.deepEqual(parsePreferencesUpdate(base), { ok: true, preferences: base });
  for (const bad of [
    { value: "Mars/Base", source: "manual" },
    { value: "Europe/London", source: "gps" },
    { value: "Europe/London", source: "manual", extra: 1 },
    "Europe/London",
    null,
  ]) {
    const result = parsePreferencesUpdate({ ...base, timezone: bad });
    assert.equal(result.ok, false, JSON.stringify(bad));
  }
  assert.equal(parseTimezoneInput({ value: "europe/london", source: "detected" })?.value, "Europe/London");
  assert.deepEqual(settingsResponseFromRow({ timezone: "America/Chicago", timezone_source: "detected" }).timezone, { value: "America/Chicago", source: "detected" });
  assert.equal(settingsResponseFromRow({ timezone: "Nowhere/Land", timezone_source: "manual" }).timezone, null);
  assert.equal(settingsResponseFromRow(null).timezone, null);
  assert.equal(settingsResponseFromRow({ timezone: "UTC", timezone_source: "detected" }).preferences.occasionReminders, false);
});
