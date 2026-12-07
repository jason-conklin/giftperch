import type { SupabaseClient } from "@supabase/supabase-js";
import { trustedAvatarStoragePath } from "@/lib/selfProfileSharing";

/**
 * Avatar storage rules shared by the browser uploads, the gift profile import,
 * the shared photo route and account deletion. They mirror the storage
 * policies in supabase/migrations/20261206130000_harden_avatar_storage.sql.
 */

export type AvatarBucket = "recipient-avatars" | "avatars";

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Accepted image types and the file extension each is stored under. */
export const AVATAR_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

export const AVATAR_FILE_ERROR = "Choose a PNG, JPEG, WebP, GIF or AVIF image smaller than 5 MB.";

/** Null when the file can be uploaded, otherwise a message for the user. */
export function avatarFileError(file: { type: string; size: number }): string | null {
  if (!AVATAR_MIME_EXTENSIONS[file.type] || file.size <= 0 || file.size > AVATAR_MAX_BYTES) {
    return AVATAR_FILE_ERROR;
  }
  return null;
}

/** The extension for a validated file, taken from its type rather than its name. */
export function avatarExtension(file: { type: string }): string {
  return AVATAR_MIME_EXTENSIONS[file.type] ?? "png";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether an object path belongs to the user under any naming convention the app has used. */
export function isOwnedAvatarPath(bucket: string, path: string, userId: string): boolean {
  if (!UUID.test(userId) || !path || path.includes("..")) return false;
  const inFolder = path.startsWith(`${userId}/`) && path.length > userId.length + 1;
  const flat = !path.includes("/");
  if (bucket === "recipient-avatars") {
    return inFolder || (flat && path.startsWith(`recipient-${userId}-`));
  }
  if (bucket === "avatars") {
    return inFolder || (flat && path.startsWith(`user-${userId}-`));
  }
  return false;
}

/** The storage location of an avatar URL, only when it is one of the user's own objects. */
export function ownedAvatarObject(
  url: string | null | undefined,
  userId: string,
  supabaseUrl: string | null | undefined,
): { bucket: AvatarBucket; path: string } | null {
  const location = trustedAvatarStoragePath(url, supabaseUrl);
  if (!location || !isOwnedAvatarPath(location.bucket, location.path, userId)) return null;
  return location;
}

/**
 * Removes a replaced or no-longer-used avatar object from storage. Best effort
 * and safe by construction: it only touches objects in the user's own paths,
 * skips any object still referenced by one of the user's profiles, and never
 * throws (a failure leaves an orphaned file, not a broken photo).
 */
export async function releaseAvatarObject(
  supabase: SupabaseClient,
  userId: string,
  url: string | null | undefined,
): Promise<boolean> {
  const location = ownedAvatarObject(url, userId, process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!location || !url) return false;
  try {
    const [recipients, profile] = await Promise.all([
      supabase
        .from("recipient_profiles")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("avatar_url", url),
      supabase
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("id", userId)
        .eq("avatar_url", url),
    ]);
    if (recipients.error || profile.error) return false;
    if ((recipients.count ?? 0) > 0 || (profile.count ?? 0) > 0) return false;
    const { error } = await supabase.storage.from(location.bucket).remove([location.path]);
    return !error;
  } catch {
    return false;
  }
}
