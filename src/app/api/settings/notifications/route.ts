import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import {
  parsePreferencesUpdate,
  settingsResponseFromRow,
  type UserSettingsRow,
} from "@/lib/notificationPreferences";
import { userFromRequest } from "@/server/adminAuth";

/**
 * Occasion reminder preferences for the signed-in user (GiftPerch's only
 * optional notification email).
 *
 * The browser has no direct database access to user_settings (see migration
 * 20261207120000): this route is the only way to read or change it. It
 * verifies the caller's access token and reads and writes only that user's
 * row. The retired weekly digest and affiliate report columns are neither
 * read nor written (see migration 20261208130000).
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const COLUMNS =
  "send_occasion_reminders, occasion_reminder_lead_days, timezone, timezone_source";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const user = await userFromRequest(supabase, request.headers);
  if (!user) return json({ error: "Unauthorized" }, 401);

  const { data, error } = await supabase
    .from("user_settings")
    .select(COLUMNS)
    .eq("user_id", user.id)
    .maybeSingle<UserSettingsRow>();
  if (error) {
    console.error("Notification preferences: read failed", { code: error.code });
    return json({ error: "We couldn't load your notification preferences." }, 500);
  }
  return json(settingsResponseFromRow(data));
}

export async function PUT(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const user = await userFromRequest(supabase, request.headers);
  if (!user) return json({ error: "Unauthorized" }, 401);

  const body = await request.json().catch(() => null);
  const parsed = parsePreferencesUpdate(body);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);

  const row: Record<string, unknown> = {
    user_id: user.id,
    send_occasion_reminders: parsed.preferences.occasionReminders,
    occasion_reminder_lead_days: parsed.preferences.reminderLeadDays,
  };
  // The delivery timezone changes only when the person sent one (validated above). It never turns
  // anything on by itself.
  if (parsed.timezone) {
    row.timezone = parsed.timezone.value;
    row.timezone_source = parsed.timezone.source;
    row.timezone_updated_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from("user_settings")
    .upsert(row, { onConflict: "user_id" })
    .select(COLUMNS)
    .single<UserSettingsRow>();
  if (error) {
    console.error("Notification preferences: save failed", { code: error.code });
    return json({ error: "We couldn't save your notification preferences. Please try again." }, 500);
  }
  return json(settingsResponseFromRow(data));
}
