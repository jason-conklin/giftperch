import {
  normalizePreferenceLabel,
  preferenceKey,
  splitRecipientRecommendationPreferences,
  type RecipientPreferenceEntry,
} from "@/lib/recipientRecommendationContext";

/**
 * Shareable gift profiles.
 *
 * A person's own gift profile is the `recipient_profiles` row with
 * `is_self = true`. Its owner can explicitly turn sharing on, which issues an
 * opaque `self_slug` share token (see the `set_gift_profile_sharing` RPC).
 * Anyone with the link sees only the allowlisted fields below; importing
 * creates an independent recipient owned by the importer
 * (`import_shared_gift_profile` RPC).
 */

/** Columns the public page may read. Nothing else leaves the server. */
export const PUBLIC_GIFT_PROFILE_COLUMNS =
  "id, name, notes, birthday, avatar_url, avatar_icon";

/** Tokens are 32 URL-safe characters today; legacy and future lengths are tolerated. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function isPlausibleShareToken(value: unknown): value is string {
  return typeof value === "string" && SHARE_TOKEN_PATTERN.test(value);
}

export function giftProfileSharePath(token: string) {
  return `/profile/${encodeURIComponent(token)}`;
}

/**
 * Public URL for a shared profile's photo. The storage path is never exposed
 * because it contains the owner's account id.
 */
export function giftProfileAvatarPath(token: string) {
  return `/api/gift-profiles/${encodeURIComponent(token)}/avatar`;
}

export const MAX_SHARED_PREFERENCES = 60;
export const MAX_SHARED_NOTES_LENGTH = 2000;

export type SharedProfileRow = Readonly<{
  name: string | null;
  notes: string | null;
  birthday: string | null;
  avatar_url: string | null;
  avatar_icon: string | null;
}>;

/** The complete public response model for a shared gift profile. */
export type PublicGiftProfile = Readonly<{
  name: string;
  firstName: string;
  about: string | null;
  /** Month and day only, e.g. "April 12". The year is never shown publicly. */
  birthdayLabel: string | null;
  /** True when a project-hosted photo exists; served via giftProfileAvatarPath. */
  hasPhoto: boolean;
  avatarIcon: string | null;
  interests: ReadonlyArray<string>;
  avoidances: ReadonlyArray<string>;
}>;

export function firstNameOf(name: string) {
  const trimmed = name.trim();
  return trimmed.split(/\s+/)[0] || trimmed;
}

export function formatBirthdayMonthDay(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Accept only avatars hosted in this project's public avatar buckets, so a
 * shared page can never be used to load arbitrary third-party images.
 */
export function trustedAvatarStoragePath(
  url: string | null | undefined,
  supabaseUrl: string | null | undefined,
): { bucket: "recipient-avatars" | "avatars"; path: string } | null {
  if (!url || !supabaseUrl) return null;
  let parsed: URL;
  let base: URL;
  try {
    parsed = new URL(url);
    base = new URL(supabaseUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== base.origin) return null;
  const match = parsed.pathname.match(
    /^\/storage\/v1\/object\/public\/(recipient-avatars|avatars)\/(.+)$/,
  );
  if (!match) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if (!path || path.includes("..") || path.startsWith("/")) return null;
  return { bucket: match[1] as "recipient-avatars" | "avatars", path };
}

export function splitSharedProfilePreferences(
  entries: ReadonlyArray<RecipientPreferenceEntry>,
) {
  const { positive, avoidances } = splitRecipientRecommendationPreferences(entries);
  return {
    interests: positive.map((entry) => entry.label),
    avoidances,
  };
}

function dedupeLabels(labels: ReadonlyArray<string>) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const label of labels) {
    const normalized = normalizePreferenceLabel(label);
    const key = preferenceKey(normalized);
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
    if (result.length >= MAX_SHARED_PREFERENCES) break;
  }
  return result;
}

/** Maps a database row to the public model, keeping only allowlisted fields. */
export function toPublicGiftProfile(
  row: SharedProfileRow,
  preferences: ReadonlyArray<RecipientPreferenceEntry>,
  supabaseUrl: string | null | undefined,
): PublicGiftProfile | null {
  const name = row.name?.trim();
  if (!name) return null;
  const { interests, avoidances } = splitSharedProfilePreferences(preferences);
  const about = row.notes?.trim().slice(0, MAX_SHARED_NOTES_LENGTH) || null;
  return {
    name,
    firstName: firstNameOf(name),
    about,
    birthdayLabel: formatBirthdayMonthDay(row.birthday),
    hasPhoto: Boolean(trustedAvatarStoragePath(row.avatar_url, supabaseUrl)),
    avatarIcon: row.avatar_icon?.trim() || null,
    interests: dedupeLabels(interests),
    avoidances: dedupeLabels(avoidances),
  };
}

export type GiftProfileImportErrorCode =
  | "not_authenticated"
  | "profile_unavailable"
  | "own_profile"
  | "invalid_relationship"
  | "invalid_budget"
  | "unknown";

export function importErrorCodeFrom(message: string | null | undefined): GiftProfileImportErrorCode {
  const known: GiftProfileImportErrorCode[] = [
    "not_authenticated",
    "profile_unavailable",
    "own_profile",
    "invalid_relationship",
    "invalid_budget",
  ];
  return known.find((code) => message?.includes(code)) ?? "unknown";
}

export function importErrorMessage(code: GiftProfileImportErrorCode, name?: string) {
  switch (code) {
    case "not_authenticated":
      return "Please log in again to add this profile.";
    case "profile_unavailable":
      return "This gift profile is no longer available. Ask for a new link.";
    case "own_profile":
      return "This is your own gift profile, so it can’t be added to your recipients.";
    case "invalid_relationship":
      return "Relationship must be 60 characters or fewer.";
    case "invalid_budget":
      return "Check the budget amounts. The minimum can’t be more than the maximum.";
    default:
      return `We couldn’t add ${name ?? "this profile"} right now. Please try again.`;
  }
}
