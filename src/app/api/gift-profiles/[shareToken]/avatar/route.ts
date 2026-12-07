import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { isPlausibleShareToken, trustedAvatarStoragePath } from "@/lib/selfProfileSharing";
import { findSharedSourceProfile } from "@/server/giftProfiles/sharedGiftProfiles";
import { avatarFileError } from "@/lib/avatarStorage";
import { clientAddress, consumeRateLimit, RATE_LIMITS } from "@/server/rateLimit";

export const dynamic = "force-dynamic";

const notFound = () =>
  new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * Serves the photo of a currently shared gift profile without exposing its
 * storage path (which contains the owner's account id). Stops working as soon
 * as sharing is turned off or the link is regenerated.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ shareToken: string }> },
) {
  const { shareToken } = await params;
  if (!isPlausibleShareToken(shareToken)) return notFound();

  const { allowed, retryAfter } = await consumeRateLimit(
    RATE_LIMITS.profileAvatar,
    clientAddress(request.headers),
  );
  if (!allowed) {
    return new NextResponse(null, {
      status: 429,
      headers: { "Retry-After": String(retryAfter), "Cache-Control": "private, no-store" },
    });
  }

  const supabase = getSupabaseServerClient();
  const { source } = await findSharedSourceProfile(supabase, shareToken);
  const location = trustedAvatarStoragePath(
    source?.avatar_url,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  if (!location) return notFound();

  const { data: blob, error } = await supabase.storage
    .from(location.bucket)
    .download(location.path);
  if (error || !blob || avatarFileError(blob)) {
    return notFound();
  }

  return new NextResponse(blob, {
    status: 200,
    headers: {
      "Content-Type": blob.type,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Referrer-Policy": "no-referrer",
    },
  });
}
