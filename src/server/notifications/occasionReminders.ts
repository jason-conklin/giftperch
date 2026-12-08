/**
 * Occasion reminder emails (Phase 3): which reminders are due, queueing them in the Phase 2
 * delivery ledger, and composing each email immediately before it is sent.
 *
 * When a reminder is due (for one occurrence of one occasion):
 *   reminder day   = occurrence date - lead days (the person's 1, 7 or 14-day preference)
 *   scheduled for  = 9:00 on the reminder day in the person's timezone (a target, not a promise)
 *   catch-up       = if runs were delayed or missed, it may still go out up to 0 / 2 / 3 days
 *                    late (1 / 7 / 14-day lead), and never on or after the occasion day itself
 *   not sent when  - the person has no valid timezone yet (never guessed),
 *                  - they opted in after the scheduled time (no backlog for new opt-ins),
 *                  - the occasion is gone, changed date, or isn't theirs any more.
 * Each occurrence gets at most one reminder: the ledger's dedupe key names the user, the occasion
 * and the occurrence date, not the lead time (see 20261208120000_occasion_reminders.sql).
 *
 * Immediately before sending, the composer re-reads the occasion and the person's current
 * preferences: a stale reminder is skipped, and one whose lead time was shortened is moved to the
 * new reminder day rather than sent early.
 *
 * Email content: the occasion, the recipient's first-name-level display name, the date and the
 * days remaining, plus a link to the person's Occasions page. Service content only: no advertising,
 * affiliate or product links, offers, recommendations, notes, ages, budgets, interests or tracking
 * pixels.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addDays,
  daysBetween,
  nextOccurrence,
  occasionSources,
  parseDateOnly,
  type OccasionEventRow,
  type OccasionRecipient,
  type OccasionSource,
} from "../../lib/occasions/occurrences";
import { isReminderLeadDays, type ReminderLeadDays } from "../../lib/notificationPreferences";
import { normalizeTimeZone } from "../../lib/timezone";
import type { NotificationEmailContent } from "./emailLayout";
import type { Claim, DeliveryScope } from "./store";
import { createUnsubscribeToken, hashUnsubscribeToken, UNSUBSCRIBE_TOKEN_TTL_DAYS } from "./unsubscribeToken";
import type { Composer } from "./worker";
import { localDate, zonedTimeToUtc } from "./zonedTime";

export const REMINDER_LOCAL_HOUR = 9;
/** How many days late a delayed reminder may still be sent, by lead time. */
export const CATCH_UP_DAYS: Record<ReminderLeadDays, number> = { 1: 0, 7: 2, 14: 3 };

export type ReminderWindow = {
  occurrenceDate: string;
  reminderDate: string;
  leadDays: ReminderLeadDays;
  scheduledFor: Date;
  expiresAt: Date;
};

/** When a reminder for this occurrence is meant to go out, and when it becomes too late. */
export function reminderWindow(occurrenceDate: string, leadDays: ReminderLeadDays, timeZone: string): ReminderWindow {
  const reminderDate = addDays(occurrenceDate, -leadDays);
  const scheduledFor = zonedTimeToUtc(reminderDate, REMINDER_LOCAL_HOUR, 0, timeZone);
  const catchUpEnds = zonedTimeToUtc(addDays(reminderDate, CATCH_UP_DAYS[leadDays] + 1), 0, 0, timeZone);
  const occasionStarts = zonedTimeToUtc(occurrenceDate, 0, 0, timeZone);
  const expiresAt = new Date(Math.min(catchUpEnds.getTime(), occasionStarts.getTime()));
  return { occurrenceDate, reminderDate, leadDays, scheduledFor, expiresAt };
}

export type ReminderEvaluation =
  | { status: "due"; window: ReminderWindow; daysRemaining: number }
  | { status: "not_yet"; window: ReminderWindow }
  | { status: "missed"; window: ReminderWindow }
  | { status: "before_opt_in"; window: ReminderWindow }
  | { status: "no_upcoming" };

/**
 * Whether the next occurrence of `source` (strictly after today, in the person's timezone) is due
 * for a reminder at `now`.
 */
export function evaluateReminder(
  source: Pick<OccasionSource, "annual" | "base">,
  options: { now: Date; timeZone: string; leadDays: ReminderLeadDays; optedInAt: Date | null },
): ReminderEvaluation {
  const today = localDate(options.now, options.timeZone);
  const occurrence = nextOccurrence(source, addDays(today, 1));
  if (!occurrence) return { status: "no_upcoming" };
  const window = reminderWindow(occurrence, options.leadDays, options.timeZone);
  const now = options.now.getTime();
  if (now < window.scheduledFor.getTime()) return { status: "not_yet", window };
  if (now >= window.expiresAt.getTime()) return { status: "missed", window };
  if (!options.optedInAt || options.optedInAt.getTime() > window.scheduledFor.getTime()) {
    return { status: "before_opt_in", window };
  }
  return { status: "due", window, daysRemaining: daysBetween(today, occurrence) };
}

// ---------------------------------------------------------------------------
// Data access (service role). Everything is read per run; nothing about occasions is copied
// except the ids and the occurrence date in the snapshot table.
// ---------------------------------------------------------------------------

export type ReminderSettings = {
  userId: string;
  leadDays: ReminderLeadDays;
  optedInAt: Date | null;
  consenting: boolean;
  timeZone: string | null;
};

type SettingsRow = {
  user_id: string;
  send_occasion_reminders: boolean | null;
  occasion_reminders_opted_in_at: string | null;
  occasion_reminder_lead_days: number | null;
  timezone: string | null;
};

const SETTINGS_COLUMNS =
  "user_id, send_occasion_reminders, occasion_reminders_opted_in_at, occasion_reminder_lead_days, timezone";

function settingsFrom(row: SettingsRow): ReminderSettings {
  return {
    userId: row.user_id,
    leadDays: isReminderLeadDays(row.occasion_reminder_lead_days) ? row.occasion_reminder_lead_days : 7,
    optedInAt: row.occasion_reminders_opted_in_at ? new Date(row.occasion_reminders_opted_in_at) : null,
    consenting: row.send_occasion_reminders === true && Boolean(row.occasion_reminders_opted_in_at),
    timeZone: normalizeTimeZone(row.timezone),
  };
}

function fail(operation: string, error: { code?: string } | null): never {
  throw new Error(`occasion reminders: ${operation} failed (${error?.code ?? "unknown"})`);
}

const PAGE = 500;
const ID_CHUNK = 100;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export type UserOccasions = { recipients: OccasionRecipient[]; events: OccasionEventRow[] };

export interface OccasionData {
  /** Everyone who has explicitly opted in to occasion reminders. */
  optedInUsers(): Promise<ReminderSettings[]>;
  /** Current settings for one person (null when they have no row). */
  settings(userId: string): Promise<ReminderSettings | null>;
  /** Each user's recipients (not their own "self" profile) and those recipients' events. */
  occasions(userIds: string[]): Promise<Map<string, UserOccasions>>;
  /** The occasion snapshot of a queued reminder. */
  snapshot(deliveryId: string): Promise<OccasionSnapshot | null>;
  /** When the delivery was first attempted (for identical retries), or null. */
  firstAttemptAt(deliveryId: string): Promise<Date | null>;
  /**
   * Whether another reminder about the same occasion was (or may have been) sent within this
   * reminder's lead window, e.g. its date was edited and edited back while this one waited.
   */
  superseded(deliveryId: string): Promise<boolean>;
  /** The account holder's name for the greeting, or null. */
  greetingName(userId: string): Promise<string | null>;
}

export type OccasionSnapshot = {
  deliveryId: string;
  userId: string;
  sourceType: "birthday" | "event";
  sourceId: string;
  recipientId: string;
  occurrenceDate: string;
  leadDays: ReminderLeadDays;
};

export class SupabaseOccasionData implements OccasionData {
  constructor(private readonly db: SupabaseClient) {}

  async optedInUsers() {
    const users: ReminderSettings[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await this.db
        .from("user_settings")
        .select(SETTINGS_COLUMNS)
        .eq("send_occasion_reminders", true)
        .not("occasion_reminders_opted_in_at", "is", null)
        .order("user_id")
        .range(offset, offset + PAGE - 1);
      if (error) fail("optedInUsers", error);
      users.push(...((data ?? []) as SettingsRow[]).map(settingsFrom));
      if (!data || data.length < PAGE) return users;
    }
  }

  async settings(userId: string) {
    const { data, error } = await this.db.from("user_settings").select(SETTINGS_COLUMNS).eq("user_id", userId).maybeSingle();
    if (error) fail("settings", error);
    return data ? settingsFrom(data as SettingsRow) : null;
  }

  async occasions(userIds: string[]) {
    const result = new Map<string, UserOccasions>();
    for (const id of userIds) result.set(id, { recipients: [], events: [] });
    const owner = new Map<string, string>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await this.db
          .from("recipient_profiles")
          .select("id, user_id, name, birthday")
          .in("user_id", ids)
          .eq("is_self", false)
          .order("id")
          .range(offset, offset + PAGE - 1);
        if (error) fail("recipients", error);
        for (const row of (data ?? []) as { id: string; user_id: string; name: string; birthday: string | null }[]) {
          owner.set(row.id, row.user_id);
          result.get(row.user_id)?.recipients.push({ id: row.id, name: row.name, birthday: row.birthday });
        }
        if (!data || data.length < PAGE) break;
      }
    }
    for (const ids of chunks([...owner.keys()], ID_CHUNK)) {
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await this.db
          .from("recipient_events")
          .select("id, recipient_id, label, event_type, event_date, occurs_every_year")
          .in("recipient_id", ids)
          .order("id")
          .range(offset, offset + PAGE - 1);
        if (error) fail("events", error);
        for (const row of (data ?? []) as OccasionEventRow[]) {
          const userId = row.recipient_id ? owner.get(row.recipient_id) : undefined;
          if (userId) result.get(userId)?.events.push(row);
        }
        if (!data || data.length < PAGE) break;
      }
    }
    return result;
  }

  async snapshot(deliveryId: string): Promise<OccasionSnapshot | null> {
    const { data, error } = await this.db
      .from("notification_occasion_reminders")
      .select("delivery_id, user_id, source_type, source_id, recipient_id, occurrence_date, lead_days")
      .eq("delivery_id", deliveryId)
      .maybeSingle();
    if (error) fail("snapshot", error);
    if (!data) return null;
    const row = data as Record<string, string | number>;
    return {
      deliveryId: String(row.delivery_id),
      userId: String(row.user_id),
      sourceType: row.source_type === "birthday" ? "birthday" : "event",
      sourceId: String(row.source_id),
      recipientId: String(row.recipient_id),
      occurrenceDate: String(row.occurrence_date),
      leadDays: isReminderLeadDays(Number(row.lead_days)) ? (Number(row.lead_days) as ReminderLeadDays) : 7,
    };
  }

  async firstAttemptAt(deliveryId: string) {
    const { data, error } = await this.db
      .from("notification_deliveries")
      .select("first_attempt_at")
      .eq("id", deliveryId)
      .maybeSingle();
    if (error) fail("firstAttemptAt", error);
    const value = (data as { first_attempt_at: string | null } | null)?.first_attempt_at;
    return value ? new Date(value) : null;
  }

  async superseded(deliveryId: string) {
    const { data, error } = await this.db.rpc("notification_occasion_reminder_superseded", { p_delivery_id: deliveryId });
    if (error) fail("superseded", error);
    return data === true;
  }

  async greetingName(userId: string) {
    const { data } = await this.db.from("profiles").select("display_name").eq("id", userId).maybeSingle();
    const saved = (data as { display_name: string | null } | null)?.display_name;
    if (saved?.trim()) return saved;
    const { data: auth } = await this.db.auth.admin.getUserById(userId);
    const metadata = auth?.user?.user_metadata as Record<string, unknown> | undefined;
    for (const key of ["full_name", "name"]) {
      const value = metadata?.[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Queueing (producer). Runs at the start of a live worker run, only when the occasion reminder
// switches are on. Writes nothing in dry-run mode.
// ---------------------------------------------------------------------------

export interface OccasionReminderQueue {
  enqueue(input: {
    userId: string;
    source: OccasionSource;
    window: ReminderWindow;
  }): Promise<"queued" | "duplicate" | "not_opted_in" | "source_not_found" | "recently_reminded" | "not_in_test_scope">;
}

export class SupabaseOccasionReminderQueue implements OccasionReminderQueue {
  constructor(
    private readonly db: SupabaseClient,
    private readonly unsubscribeSecret: string,
  ) {}

  async enqueue({ userId, source, window }: { userId: string; source: OccasionSource; window: ReminderWindow }) {
    const id = randomUUID();
    const token = createUnsubscribeToken(this.unsubscribeSecret, id);
    const unsubscribeExpires = new Date(window.scheduledFor.getTime() + UNSUBSCRIBE_TOKEN_TTL_DAYS * 86_400_000);
    const { data, error } = await this.db.rpc("notification_enqueue_occasion_reminder", {
      p_id: id,
      p_user_id: userId,
      p_source_type: source.sourceType,
      p_source_id: source.sourceId,
      p_recipient_id: source.recipientId,
      p_occurrence_date: window.occurrenceDate,
      p_lead_days: window.leadDays,
      p_scheduled_for: window.scheduledFor.toISOString(),
      p_expires_at: window.expiresAt.toISOString(),
      p_unsubscribe_token_hash: hashUnsubscribeToken(token),
      p_unsubscribe_expires_at: unsubscribeExpires.toISOString(),
    });
    if (error) fail("enqueue", error);
    return data as "queued" | "duplicate" | "not_opted_in" | "source_not_found" | "recently_reminded" | "not_in_test_scope";
  }
}

/**
 * The ledger key for one occasion's reminder. Must match notification_enqueue_occasion_reminder's
 * `v_key` (migration 20261208120000); dry runs use it to report reminders that are already queued.
 */
export function occasionReminderDedupeKey(userId: string, source: Pick<OccasionSource, "sourceType" | "sourceId">, occurrenceDate: string) {
  return `occasion_reminder:${userId}:${source.sourceType === "birthday" ? "b" : "e"}:${source.sourceId}:${occurrenceDate}`;
}

/** Read-only: which of these ledger keys already exist (for dry-run reporting). */
export async function existingDeliveryKeys(db: SupabaseClient, keys: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const batch of chunks(keys, ID_CHUNK)) {
    const { data, error } = await db.from("notification_deliveries").select("dedupe_key").in("dedupe_key", batch);
    if (error) fail("existingDeliveryKeys", error);
    for (const row of (data ?? []) as { dedupe_key: string }[]) found.add(row.dedupe_key);
  }
  return found;
}

/**
 * Finds every reminder due now and (unless `queue` is null, as in dry runs) queues it.
 * Returns counts only. In a dry run, `existingKeys` (read-only) splits `due` into reminders already
 * in the ledger and ones a live run would try to queue.
 */
export async function queueDueOccasionReminders(options: {
  data: OccasionData;
  queue: OccasionReminderQueue | null;
  now: Date;
  existingKeys?: (keys: string[]) => Promise<Set<string>>;
  /** Controlled-test scope (candidate selection). The database checks it again when queueing. */
  scope?: DeliveryScope;
}): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const bump = (key: string, by = 1) => {
    counts[key] = (counts[key] ?? 0) + by;
  };

  const consenting = (await options.data.optedInUsers()).filter((user) => user.consenting);
  bump("users_opted_in", consenting.length);
  const scope = options.scope;
  const users = !scope || scope.mode === "all"
    ? consenting
    : consenting.filter((user) => scope.mode === "test_only" && scope.userIds.has(user.userId));
  if (users.length < consenting.length) bump("users_outside_test_scope", consenting.length - users.length);
  const withZone = users.filter((user) => {
    if (user.timeZone) return true;
    bump("users_without_timezone");
    return false;
  });

  const previewKeys: string[] = [];
  for (const batch of chunks(withZone, ID_CHUNK)) {
    const occasions = await options.data.occasions(batch.map((user) => user.userId));
    for (const user of batch) {
      const mine = occasions.get(user.userId) ?? { recipients: [], events: [] };
      for (const source of occasionSources(mine.recipients, mine.events)) {
        const evaluation = evaluateReminder(source, {
          now: options.now,
          timeZone: user.timeZone as string,
          leadDays: user.leadDays,
          optedInAt: user.optedInAt,
        });
        if (evaluation.status !== "due") {
          if (evaluation.status !== "not_yet" && evaluation.status !== "no_upcoming") bump(`not_due_${evaluation.status}`);
          continue;
        }
        bump("due");
        if (!options.queue) {
          previewKeys.push(occasionReminderDedupeKey(user.userId, source, evaluation.window.occurrenceDate));
          continue;
        }
        bump(await options.queue.enqueue({ userId: user.userId, source, window: evaluation.window }));
      }
    }
  }
  if (!options.queue && options.existingKeys && previewKeys.length) {
    const existing = await options.existingKeys(previewKeys);
    const already = previewKeys.filter((key) => existing.has(key)).length;
    bump("due_already_queued", already);
    bump("due_not_yet_queued", previewKeys.length - already);
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Composing (immediately before each send).
// ---------------------------------------------------------------------------

const MAX_NAME = 40;
const MAX_LABEL = 60;

/** Plain, single-line, bounded text from user input (escaping happens in the layout). */
export function cleanText(value: string | null | undefined, max: number): string {
  const text = (value ?? "")
    // Control, zero-width and bidirectional override characters.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The first word of the account holder's name, if it looks like a name (never an email address). */
export function greetingFirstName(value: string | null | undefined): string | null {
  const text = cleanText(value, 80);
  if (!text || text.includes("@") || /^https?:/i.test(text)) return null;
  const first = text.split(" ")[0];
  return first && first.length <= 30 ? first : null;
}

export const possessive = (name: string) => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

function whenPhrase(daysRemaining: number) {
  if (daysRemaining === 1) return "tomorrow";
  return `in ${daysRemaining} days`;
}

/** "Monday, December 14" (with the year when it isn't this year). */
export function formatOccasionDate(occurrenceDate: string, todayLocal: string): string {
  const parts = parseDateOnly(occurrenceDate);
  if (!parts) return occurrenceDate;
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
  const sameYear = todayLocal.slice(0, 4) === occurrenceDate.slice(0, 4);
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** Turns a free-text label into something that reads well inside a sentence. */
function occasionPhrase(source: OccasionSource, recipientName: string) {
  if (source.isBirthday) {
    return recipientName ? `${possessive(recipientName)} birthday` : "A birthday";
  }
  const label = cleanText(source.label, MAX_LABEL) || "An upcoming occasion";
  // "Sarah's graduation" already says who it's for.
  if (!recipientName || label.toLowerCase().includes(recipientName.toLowerCase())) return label;
  return `${label} for ${recipientName}`;
}

export type ReminderContentInput = {
  source: OccasionSource;
  occurrenceDate: string;
  daysRemaining: number;
  todayLocal: string;
  leadDays: ReminderLeadDays;
  greetingName: string | null;
  siteUrl: string;
};

/** The email for one reminder. Plain text only; renderNotificationEmail escapes it. */
export function occasionReminderContent(input: ReminderContentInput): NotificationEmailContent {
  const recipientName = cleanText(input.source.recipientName, MAX_NAME);
  const occasion = occasionPhrase(input.source, recipientName);
  const when = whenPhrase(input.daysRemaining);
  const date = formatOccasionDate(input.occurrenceDate, input.todayLocal);
  const firstName = greetingFirstName(input.greetingName);

  const subject = `${occasion} is ${when}! \u{1F381}`;
  const heading = `${occasion} is ${when}`;
  const lead = input.source.isBirthday
    ? `${occasion} is on ${date}${input.daysRemaining === 1 ? ", which is tomorrow" : `, just ${input.daysRemaining} days away`}.`
    : `${occasion} is coming up on ${date}${input.daysRemaining === 1 ? ", which is tomorrow" : `, ${input.daysRemaining} days from now`}.`;
  const details = recipientName
    ? `You can see this occasion, and everything you've saved for ${recipientName}, in GiftPerch.`
    : "You can see this occasion, and everything you've saved for it, in GiftPerch.";

  // The Occasions page lists every birthday and custom occasion. It needs sign-in, and a
  // signed-out visitor returns here after signing in.
  const url = new URL("/occasions", input.siteUrl);

  return {
    kind: "occasion_reminder",
    subject,
    preheader: `${date}. A reminder you asked for in GiftPerch.`,
    eyebrow: "Occasion reminder",
    heading,
    paragraphs: [
      firstName ? `Hi ${firstName},` : "Hi there,",
      lead,
      details,
      `You asked for reminders ${input.leadDays === 1 ? "1 day" : `${input.leadDays} days`} before each occasion. You can change that anytime in your settings.`,
    ],
    button: { label: "View upcoming occasions", url: url.toString() },
  };
}

export type DeferResult = { defer: { scheduledFor: Date; expiresAt: Date; leadDays: ReminderLeadDays; reason: string } };

/**
 * The occasion reminder composer for the worker. Re-validates everything against the database
 * immediately before sending:
 *   - the snapshot exists and the person still consents and has a valid timezone,
 *   - the occasion still exists, is theirs, and its next occurrence is still the one reminded,
 *   - the occasion hasn't started yet in their timezone,
 *   - their lead time hasn't been shortened since (then the reminder is moved, not sent).
 */
export function createOccasionReminderComposer(options: {
  data: OccasionData;
  siteUrl: string;
  now?: () => Date;
}): Composer {
  const now = options.now ?? (() => new Date());
  return async ({ claim }: { claim: Claim }) => {
    const { data } = options;
    const snapshot = await data.snapshot(claim.deliveryId);
    if (!snapshot || snapshot.userId !== claim.userId) return { skip: "occasion_snapshot_missing" };

    const settings = await data.settings(claim.userId);
    if (!settings?.consenting) return { skip: "consent_revoked" };
    if (!settings.timeZone) return { skip: "no_timezone" };

    const mine = (await data.occasions([claim.userId])).get(claim.userId) ?? { recipients: [], events: [] };
    const source = occasionSources(mine.recipients, mine.events).find(
      (candidate) => candidate.sourceType === snapshot.sourceType && candidate.sourceId === snapshot.sourceId,
    );
    if (!source || source.recipientId !== snapshot.recipientId) return { skip: "occasion_removed" };

    // A retry of an attempt that may have reached the provider must produce the same email, so it
    // is worded as of the first attempt.
    const firstAttempt = claim.retryingAmbiguous ? await data.firstAttemptAt(claim.deliveryId) : null;
    const reference = firstAttempt ?? now();
    const today = localDate(reference, settings.timeZone);
    const occurrence = nextOccurrence(source, addDays(today, 1));
    if (snapshot.occurrenceDate <= today) return { skip: "occasion_passed" };
    if (occurrence !== snapshot.occurrenceDate) return { skip: "occasion_changed" };
    if (await data.superseded(claim.deliveryId)) return { skip: "recently_reminded" };
    const daysRemaining = daysBetween(today, occurrence);

    if (!firstAttempt && daysRemaining > settings.leadDays) {
      const window = reminderWindow(occurrence, settings.leadDays, settings.timeZone);
      return {
        defer: {
          scheduledFor: window.scheduledFor,
          expiresAt: window.expiresAt,
          leadDays: settings.leadDays,
          reason: "lead_time_shortened",
        },
      } satisfies DeferResult;
    }

    return occasionReminderContent({
      source,
      occurrenceDate: occurrence,
      daysRemaining,
      todayLocal: today,
      leadDays: firstAttempt ? snapshot.leadDays : settings.leadDays,
      greetingName: await data.greetingName(claim.userId),
      siteUrl: options.siteUrl,
    });
  };
}
