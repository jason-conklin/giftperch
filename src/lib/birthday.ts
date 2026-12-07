/**
 * Birthdays are stored as `date`. When only the month and day are known (for
 * example a birthday copied from a shared gift profile, which shares the month
 * and day but never the birth year), the year is stored as 1604: a leap year
 * (so 29 February survives) that is never a real birth year, the same
 * convention common address books use for "year unknown". Occasions and
 * reminders only use the month and day, so they work unchanged.
 */
export const UNKNOWN_BIRTH_YEAR = 1604;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isBirthYearUnknown(value: string | null | undefined): boolean {
  const match = value?.match(DATE_ONLY);
  return Boolean(match && Number(match[1]) === UNKNOWN_BIRTH_YEAR);
}

/** "April 12, 1991", or "April 12" when the year is unknown. */
export function formatBirthday(value: string | null | undefined, locale?: string): string | null {
  const match = value?.match(DATE_ONLY);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  // Noon UTC avoids any timezone shifting the calendar day.
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    ...(year === UNKNOWN_BIRTH_YEAR ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/**
 * The birthday as given to PerchPal: unchanged when the year is known,
 * otherwise the ISO 8601 month-day form "--04-12" so no age is implied.
 */
export function birthdayForPrompt(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(DATE_ONLY);
  if (match && Number(match[1]) === UNKNOWN_BIRTH_YEAR) return `--${match[2]}-${match[3]}`;
  return value;
}
