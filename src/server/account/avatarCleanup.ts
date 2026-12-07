import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnedAvatarPath, type AvatarBucket } from "@/lib/avatarStorage";

const PAGE_SIZE = 1000;
const MAX_OBJECTS = 5000;
const REMOVE_BATCH = 100;

type StoredObject = { bucket: AvatarBucket; path: string };

async function listPrefix(
  supabase: SupabaseClient,
  bucket: AvatarBucket,
  folder: string,
  search: string | undefined,
  depth: number,
  out: StoredObject[],
) {
  for (let offset = 0; out.length < MAX_OBJECTS; offset += PAGE_SIZE) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(folder, { limit: PAGE_SIZE, offset, search, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    for (const entry of data ?? []) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null) {
        // A sub-folder: only ever inside the user's own folder.
        if (depth < 2 && folder) await listPrefix(supabase, bucket, path, undefined, depth + 1, out);
      } else {
        out.push({ bucket, path });
      }
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
}

/**
 * Every avatar object that belongs to the user, found by the path conventions
 * the storage policies enforce: the user's own folder in both buckets and the
 * legacy flat names (`recipient-<id>-…`, `user-<id>-…`). Objects in other
 * users' folders, including photos other people imported from this user's
 * shared profile, are never included.
 */
export async function listOwnedAvatarObjects(
  supabase: SupabaseClient,
  userId: string,
): Promise<StoredObject[]> {
  const found: StoredObject[] = [];
  await listPrefix(supabase, "recipient-avatars", userId, undefined, 0, found);
  await listPrefix(supabase, "recipient-avatars", "", `recipient-${userId}-`, 0, found);
  await listPrefix(supabase, "avatars", userId, undefined, 0, found);
  await listPrefix(supabase, "avatars", "", `user-${userId}-`, 0, found);

  const unique = new Map<string, StoredObject>();
  for (const item of found) {
    // Re-check every path: the storage search is a fuzzy prefix match.
    if (isOwnedAvatarPath(item.bucket, item.path, userId)) {
      unique.set(`${item.bucket}/${item.path}`, item);
    }
  }
  return [...unique.values()];
}

/**
 * Removes the user's own avatar objects. Never throws: returns how many were
 * removed and how many could not be listed or removed, so account deletion can
 * continue and log the shortfall.
 */
export async function removeOwnedAvatarObjects(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ removed: number; failed: number }> {
  let objects: StoredObject[];
  try {
    objects = await listOwnedAvatarObjects(supabase, userId);
  } catch {
    return { removed: 0, failed: 1 };
  }

  let removed = 0;
  let failed = 0;
  for (const bucket of ["recipient-avatars", "avatars"] as const) {
    const paths = objects.filter((item) => item.bucket === bucket).map((item) => item.path);
    for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
      const batch = paths.slice(index, index + REMOVE_BATCH);
      try {
        const { data, error } = await supabase.storage.from(bucket).remove(batch);
        if (error) {
          failed += batch.length;
        } else {
          removed += data?.length ?? 0;
          failed += batch.length - (data?.length ?? 0);
        }
      } catch {
        failed += batch.length;
      }
    }
  }
  return { removed, failed };
}
