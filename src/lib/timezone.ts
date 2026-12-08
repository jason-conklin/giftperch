/**
 * IANA timezone names (e.g. "America/New_York") for occasion reminder delivery. Used by the
 * browser (detection, the Settings picker) and the server (validation, scheduling).
 *
 * Only the browser's own Intl setting is used: no IP geolocation, GPS or location permission.
 * Unknown means unknown: nothing here falls back to UTC or Eastern Time.
 */

/** Same shape the database enforces (user_settings_timezone_format). */
const TIMEZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

export type TimezoneSource = "detected" | "manual";

export type StoredTimezone = { value: string; source: TimezoneSource };

/**
 * The canonical spelling of a real IANA timezone, or null. "Etc/Unknown", made-up names and
 * anything malformed are rejected. Case is corrected (america/new_york -> America/New_York).
 */
export function normalizeTimeZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate || candidate.length > 64 || !TIMEZONE_SHAPE.test(candidate)) return null;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: candidate }).resolvedOptions().timeZone;
    if (!resolved || !TIMEZONE_SHAPE.test(resolved) || resolved === "Etc/Unknown") return null;
    // Intl may return a different alias (e.g. Asia/Calcutta for Asia/Kolkata); keep the caller's
    // spelling when it names the same zone, so what the person chose is what they see.
    return resolved.toLowerCase() === candidate.toLowerCase() ? resolved : candidate;
  } catch {
    return null;
  }
}

export const isValidTimeZone = (value: unknown): value is string => normalizeTimeZone(value) !== null;

/** The browser's timezone, or null when the browser can't say. */
export function detectBrowserTimeZone(): string | null {
  try {
    return normalizeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return null;
  }
}

/** Every timezone this runtime knows, for the manual picker. */
export function supportedTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    const values = intl.supportedValuesOf?.("timeZone");
    if (values?.length) return values.filter((zone) => TIMEZONE_SHAPE.test(zone));
  } catch {
    // Older runtimes: fall through.
  }
  return [];
}

/** "America/New_York" -> "America / New York" for display. */
export function timeZoneLabel(zone: string): string {
  return zone.replace(/_/g, " ").replace(/\//g, " / ");
}

/** The place part of a zone, for compact labels: "America/New_York" -> "New York", "UTC" -> "UTC". */
export function timeZoneCity(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}
