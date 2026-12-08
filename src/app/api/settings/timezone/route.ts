import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { normalizeTimeZone } from "@/lib/timezone";
import { consumeRateLimit, RATE_LIMITS, tooManyRequests } from "@/server/rateLimit";
import { userFromRequest } from "@/server/adminAuth";

/**
 * Automatic timezone refresh for occasion reminders: POST { timezone } with the browser's own IANA
 * timezone (Intl), never a location.
 *
 * Writes only when all of these hold, in a single conditional update:
 *   - the person has opted in to occasion reminders (the timezone is only used for those, so it
 *     isn't stored for anyone else; Settings saves it when they opt in),
 *   - they haven't chosen a timezone by hand (a manual choice is never replaced), and
 *   - the value actually changed.
 * It never creates a row or changes any notification preference.
 * Reply: 200 { updated: boolean }.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const user = await userFromRequest(supabase, request.headers);
  if (!user) return json({ error: "Unauthorized" }, 401);

  const limit = await consumeRateLimit(RATE_LIMITS.timezoneSyncUser, user.id);
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "timezone")) {
    return json({ error: "Invalid request." }, 400);
  }
  const zone = normalizeTimeZone(body.timezone);
  if (!zone) return json({ error: "Invalid time zone." }, 400);

  const { data, error } = await supabase
    .from("user_settings")
    .update({ timezone: zone, timezone_source: "detected", timezone_updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("send_occasion_reminders", true)
    .or("timezone_source.is.null,timezone_source.eq.detected")
    .or(`timezone.is.null,timezone.neq."${zone}"`)
    .select("user_id");
  if (error) {
    console.error("Timezone sync: update failed", { code: error.code });
    return json({ error: "We couldn't save your time zone." }, 500);
  }
  return json({ updated: (data ?? []).length > 0 });
}
