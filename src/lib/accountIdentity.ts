/**
 * What the app shell shows for the signed-in account (sidebar name, avatar and
 * initials). Settings no longer edits profiles.display_name or avatar_url, so
 * existing values keep winning; accounts without them fall back to the name and
 * photo their sign-in provider (for example Google) reported, then to the email.
 */

type ProfileFields = { display_name: string | null; avatar_url: string | null };
type UserLike = {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
} | null | undefined;

const MAX_NAME_LENGTH = 80;

function metadataString(user: UserLike, keys: string[]): string | null {
  const metadata = user?.user_metadata;
  if (!metadata) return null;
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "localhost"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function accountDisplayName(profile: ProfileFields, user: UserLike): string | null {
  const saved = profile.display_name?.trim();
  if (saved) return saved.slice(0, MAX_NAME_LENGTH);
  const fromProvider = metadataString(user, ["full_name", "name"]);
  return fromProvider ? fromProvider.slice(0, MAX_NAME_LENGTH) : null;
}

export function accountAvatarUrl(profile: ProfileFields, user: UserLike): string | null {
  return (
    safeImageUrl(profile.avatar_url) ??
    safeImageUrl(metadataString(user, ["avatar_url", "picture"]))
  );
}

export function accountInitials(name: string | null, email: string | null | undefined): string {
  const source = name?.trim() || email?.split("@")[0]?.trim() || "";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  const letters =
    words.length >= 2 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "GP";
}
