import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import {
  isPlausibleShareToken,
  MAX_SHARED_PREFERENCES,
  PUBLIC_GIFT_PROFILE_COLUMNS,
  toPublicGiftProfile,
  trustedAvatarStoragePath,
  type PublicGiftProfile,
} from "@/lib/selfProfileSharing";
import { avatarExtension, avatarFileError } from "@/lib/avatarStorage";

export type SharedGiftProfileLookup =
  | { status: "available"; profile: PublicGiftProfile }
  | { status: "unavailable" }
  | { status: "error" };

type SourceProfile = {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
};

/**
 * Looks up a gift profile that its owner is currently sharing. Uses the
 * service role on the server only, filters on the explicit sharing flag and
 * returns the allowlisted public model, never the raw row.
 */
export async function getSharedGiftProfile(
  token: string,
): Promise<SharedGiftProfileLookup> {
  if (!isPlausibleShareToken(token)) return { status: "unavailable" };

  let supabase: SupabaseClient;
  try {
    supabase = getSupabaseServerClient();
  } catch {
    return { status: "error" };
  }

  const { data: row, error } = await supabase
    .from("recipient_profiles")
    .select(PUBLIC_GIFT_PROFILE_COLUMNS)
    .eq("self_slug", token)
    .eq("is_self", true)
    .eq("self_share_enabled", true)
    .maybeSingle();

  if (error) return { status: "error" };
  if (!row) return { status: "unavailable" };

  const { data: preferences, error: preferenceError } = await supabase
    .from("recipient_interests")
    .select("label, category")
    .eq("recipient_id", row.id)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(MAX_SHARED_PREFERENCES * 8);

  if (preferenceError) return { status: "error" };

  const profile = toPublicGiftProfile(
    row,
    preferences ?? [],
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  return profile ? { status: "available", profile } : { status: "unavailable" };
}

/** Internal: the source profile for an import. Never returned to clients. */
export async function findSharedSourceProfile(
  supabase: SupabaseClient,
  token: string,
): Promise<{ source: SourceProfile | null; error: boolean }> {
  if (!isPlausibleShareToken(token)) return { source: null, error: false };
  const { data, error } = await supabase
    .from("recipient_profiles")
    .select("id, user_id, name, avatar_url")
    .eq("self_slug", token)
    .eq("is_self", true)
    .eq("self_share_enabled", true)
    .maybeSingle();
  if (error) return { source: null, error: true };
  return { source: (data as SourceProfile | null) ?? null, error: false };
}

/** A client that acts as the signed-in user, so RLS and auth.uid() apply. */
export function getUserScopedSupabaseClient(accessToken: string): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Missing Supabase environment variables for user client");
  }
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Copies the source avatar into the importer's own storage folder so the
 * imported recipient is independent of later changes or deletions by the
 * profile owner. The source is read with the service role; the copy is written
 * with the importer's own client, so storage policies apply and the importer
 * owns the object. Best effort: on any failure the recipient keeps its
 * initials or preset avatar and no stray file is left behind.
 */
export async function copySharedAvatarToImporter(
  serviceClient: SupabaseClient,
  importerClient: SupabaseClient,
  sourceAvatarUrl: string | null,
  importerId: string,
  recipientId: string,
): Promise<string | null> {
  const location = trustedAvatarStoragePath(
    sourceAvatarUrl,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  if (!location) return null;

  let targetPath: string | null = null;
  try {
    const { data: blob, error } = await serviceClient.storage
      .from(location.bucket)
      .download(location.path);
    if (error || !blob) return null;
    if (avatarFileError(blob)) return null;

    targetPath = `${importerId}/imported-${recipientId}-${Date.now()}.${avatarExtension(blob)}`;
    const { error: uploadError } = await importerClient.storage
      .from("recipient-avatars")
      .upload(targetPath, blob, { contentType: blob.type, upsert: false });
    if (uploadError) {
      targetPath = null;
      return null;
    }

    const { data: publicUrl } = importerClient.storage
      .from("recipient-avatars")
      .getPublicUrl(targetPath);

    const { data: updated, error: updateError } = await importerClient
      .from("recipient_profiles")
      .update({ avatar_url: publicUrl.publicUrl })
      .eq("id", recipientId)
      .eq("user_id", importerId)
      .is("avatar_url", null)
      .select("id");
    if (updateError || !updated?.length) throw new Error("avatar not linked");
    return publicUrl.publicUrl;
  } catch {
    if (targetPath) {
      await importerClient.storage.from("recipient-avatars").remove([targetPath]).then(
        () => undefined,
        () => undefined,
      );
    }
    return null;
  }
}
