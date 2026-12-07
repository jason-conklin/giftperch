import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import {
  parsePreferencesUpdate,
  settingsResponseFromRow,
  type UserSettingsRow,
} from "@/lib/notificationPreferences";
import { isAdminUser, userFromRequest } from "@/server/adminAuth";

/**
 * Optional email notification preferences for the signed-in user.
 *
 * The browser has no direct database access to user_settings (see migration
 * 20261207120000): this route is the only way to read or change it. It
 * verifies the caller's access token, reads and writes only that user's row,
 * and applies the admin-only affiliate report flag only after server-side
 * administrator authorization. Regular users never receive that flag.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const COLUMNS =
  "send_occasion_reminders, send_weekly_digest, send_affiliate_reports, occasion_reminder_lead_days";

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
  return json(settingsResponseFromRow(data, isAdminUser(user)));
}

export async function PUT(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const user = await userFromRequest(supabase, request.headers);
  if (!user) return json({ error: "Unauthorized" }, 401);

  const isAdmin = isAdminUser(user);
  const body = await request.json().catch(() => null);
  const parsed = parsePreferencesUpdate(body, { isAdmin });
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);

  const row: Record<string, unknown> = {
    user_id: user.id,
    send_occasion_reminders: parsed.preferences.occasionReminders,
    send_weekly_digest: parsed.preferences.weeklyDigest,
    occasion_reminder_lead_days: parsed.preferences.reminderLeadDays,
  };
  // The admin-only column is written only when an administrator sent it.
  if (isAdmin && parsed.affiliateReports !== undefined) {
    row.send_affiliate_reports = parsed.affiliateReports;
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
  return json(settingsResponseFromRow(data, isAdmin));
}
