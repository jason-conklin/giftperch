/**
 * The one place GiftPerch turns stored dates into occasion occurrences. Used by the Occasions
 * calendar, the Dashboard, the Recipients list and the occasion reminder emails, so every screen
 * and every email agree on which day an occasion falls.
 *
 * Sources of occasions (see supabase/migrations/20241117000101_init_giftperch.sql):
 *   - recipient_profiles.birthday: recurs every year. A year of 1604 means "year unknown"
 *     (src/lib/birthday.ts); only the month and day are used.
 *   - recipient_events: a dated occasion for one recipient. occurs_every_year = true recurs on the
 *     same month and day every year; otherwise it happens once, on event_date.
 * Global holidays (src/lib/holidays.ts) are calendar decorations, not anyone's saved occasion.
 *
 * Rules:
 *   - Dates are calendar dates (YYYY-MM-DD) with no time or timezone. Callers decide what "today"
 *     is (the browser's local day on screen, the person's chosen timezone for emails).
 *   - 29 February recurs on 28 February in years without one (the last day of February, so the
 *     occasion never slides into March).
 *   - The same occasion entered twice is counted once: a "birthday" event on the same month and
 *     day as the recipient's profile birthday, or two identical events, are one occasion.
 */

export type DateParts = { year: number; month: number; day: number };

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A real calendar date in YYYY-MM-DD form (time parts, if any, are ignored), or null. */
export function parseDateOnly(value: string | null | undefined): DateParts | null {
  if (typeof value !== "string") return null;
  const match = DATE_ONLY.exec(value.slice(0, 10));
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export const toIsoDate = ({ year, month, day }: DateParts) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The day an annual month/day falls on in `year` (29 February becomes 28 February when needed). */
export function dateInYear(month: number, day: number, year: number): DateParts {
  return { year, month, day: Math.min(day, daysInMonth(year, month)) };
}

const utcMidnight = (iso: string) => {
  const parts = parseDateOnly(iso);
  if (!parts) throw new Error("invalid date");
  return Date.UTC(parts.year, parts.month - 1, parts.day);
};

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMidnight(to) - utcMidnight(from)) / MS_PER_DAY);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(utcMidnight(iso) + days * MS_PER_DAY);
  return toIsoDate({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
}

/** The local calendar date of a Date in the browser's timezone (for on-screen "today"). */
export function localIsoDate(date: Date): string {
  return toIsoDate({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() });
}

/** A local-time Date at noon on an ISO date (noon keeps DST shifts from changing the day). */
export function localNoon(iso: string): Date {
  const parts = parseDateOnly(iso);
  if (!parts) throw new Error("invalid date");
  return new Date(parts.year, parts.month - 1, parts.day, 12);
}

export type OccasionRecipient = {
  id: string;
  name: string;
  birthday: string | null;
};

export type OccasionEventRow = {
  id: string;
  recipient_id: string | null;
  label: string | null;
  event_type: string | null;
  event_date: string | null;
  occurs_every_year: boolean | null;
};

export type OccasionSource = {
  /** Stable identity of the occasion (not of one occurrence). */
  key: string;
  sourceType: "birthday" | "event";
  /** recipient_profiles.id for birthdays, recipient_events.id for events. */
  sourceId: string;
  recipientId: string;
  recipientName: string;
  /** The event's own label, or null for profile birthdays. */
  label: string | null;
  eventType: string | null;
  isBirthday: boolean;
  annual: boolean;
  base: DateParts;
};

const normalizedLabel = (value: string | null) => (value ?? "").trim().toLowerCase();

/**
 * Every distinct occasion for the given recipients. Events whose recipient isn't in `recipients`
 * (deleted, or someone else's) are ignored. Order: birthdays first, then events by id.
 */
export function occasionSources(
  recipients: ReadonlyArray<OccasionRecipient>,
  events: ReadonlyArray<OccasionEventRow>,
): OccasionSource[] {
  const byId = new Map(recipients.map((recipient) => [recipient.id, recipient]));
  const sources: OccasionSource[] = [];

  for (const recipient of recipients) {
    const base = parseDateOnly(recipient.birthday);
    if (!base) continue;
    sources.push({
      key: `birthday:${recipient.id}`,
      sourceType: "birthday",
      sourceId: recipient.id,
      recipientId: recipient.id,
      recipientName: recipient.name,
      label: null,
      eventType: "birthday",
      isBirthday: true,
      annual: true,
      base,
    });
  }

  const seen = new Set<string>();
  for (const event of [...events].sort((a, b) => a.id.localeCompare(b.id))) {
    const recipient = event.recipient_id ? byId.get(event.recipient_id) : undefined;
    const base = parseDateOnly(event.event_date);
    if (!recipient || !base) continue;
    const isBirthday = event.event_type === "birthday";
    const annual = event.occurs_every_year === true;

    // A "birthday" event on the profile birthday's month and day is the same birthday again.
    const profileBirthday = parseDateOnly(recipient.birthday);
    if (isBirthday && profileBirthday && profileBirthday.month === base.month && profileBirthday.day === base.day) {
      continue;
    }
    // Identical events (same recipient, date, recurrence and label) are one occasion.
    const signature = [
      recipient.id,
      annual ? `${base.month}-${base.day}` : toIsoDate(base),
      annual,
      isBirthday ? "birthday" : normalizedLabel(event.label),
    ].join("|");
    if (seen.has(signature)) continue;
    seen.add(signature);

    sources.push({
      key: `event:${event.id}`,
      sourceType: "event",
      sourceId: event.id,
      recipientId: recipient.id,
      recipientName: recipient.name,
      label: event.label?.trim() || null,
      eventType: event.event_type,
      isBirthday,
      annual,
      base,
    });
  }
  return sources;
}

/** The occurrence in a given calendar year, or null (one-time occasions in other years). */
export function occurrenceInYear(source: Pick<OccasionSource, "annual" | "base">, year: number): string | null {
  if (source.annual) return toIsoDate(dateInYear(source.base.month, source.base.day, year));
  return source.base.year === year ? toIsoDate(source.base) : null;
}

/** The first occurrence on or after `fromIso`, or null when a one-time occasion has passed. */
export function nextOccurrence(source: Pick<OccasionSource, "annual" | "base">, fromIso: string): string | null {
  const from = parseDateOnly(fromIso);
  if (!from) return null;
  if (!source.annual) {
    const date = toIsoDate(source.base);
    return date >= fromIso ? date : null;
  }
  const thisYear = toIsoDate(dateInYear(source.base.month, source.base.day, from.year));
  return thisYear >= fromIso ? thisYear : toIsoDate(dateInYear(source.base.month, source.base.day, from.year + 1));
}

/** "Birthday" for birthdays, otherwise the event's label, falling back to "Occasion". */
export function occasionLabel(source: Pick<OccasionSource, "isBirthday" | "label">): string {
  return source.isBirthday ? "Birthday" : source.label || "Occasion";
}
