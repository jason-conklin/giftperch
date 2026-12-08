/**
 * Wall-clock time in an IANA timezone, using only the runtime's Intl timezone database. Handles
 * daylight saving time: "9:00 on 2027-03-14 in America/New_York" is 13:00 UTC, while the same
 * time a week earlier is 14:00 UTC.
 */

import { toIsoDate } from "../../lib/occasions/occurrences";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

export type LocalParts = { date: string; year: number; month: number; day: number; hour: number; minute: number; second: number };

/** The local calendar date and time of an instant in `timeZone`. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const hour = parts.hour === 24 ? 0 : parts.hour;
  return {
    date: toIsoDate({ year: parts.year, month: parts.month, day: parts.day }),
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
    second: parts.second,
  };
}

export const localDate = (instant: Date, timeZone: string) => localParts(instant, timeZone).date;

/** Milliseconds the zone is ahead of UTC at `instant` (e.g. -4h for New York in summer). */
function offsetAt(instantMs: number, timeZone: string): number {
  const p = localParts(new Date(instantMs), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * The instant when the wall clock in `timeZone` shows `date` `hour`:`minute`. If DST skips that
 * time, the result is the equivalent moment just after the gap; if it repeats, the earlier one.
 */
export function zonedTimeToUtc(date: string, hour: number, minute: number, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetAt(wall, timeZone);
  const second = wall - offsetAt(first, timeZone);
  if (first === second) return new Date(first);
  // Around a transition: prefer the candidate that really shows the requested wall time, else
  // the later one (just after a spring-forward gap).
  const shows = (ms: number) => {
    const p = localParts(new Date(ms), timeZone);
    return p.date === date && p.hour === hour && p.minute === minute;
  };
  if (shows(first) && shows(second)) return new Date(Math.min(first, second));
  if (shows(first)) return new Date(first);
  if (shows(second)) return new Date(second);
  return new Date(Math.max(first, second));
}
