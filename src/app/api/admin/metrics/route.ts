import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { isAdminUser, userFromRequest } from "@/server/adminAuth";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

async function countTable(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  table: string,
) {
  const { count, error } = await supabase
    .from(table)
    .select("*", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

async function listUsersAdmin(
  supabase: ReturnType<typeof getSupabaseServerClient>,
) {
  let page = 1;
  const perPage = 1000;
  const users: { email?: string; created_at?: string }[] = [];
  let hasMore = true;

  while (hasMore) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) throw error;
    const pageUsers = data?.users ?? [];
    users.push(...pageUsers);
    hasMore = pageUsers.length >= perPage;
    if (hasMore) {
      page += 1;
    }
  }

  const registeredUserEmails = users
    .filter((user) => user.email)
    .sort((a, b) => {
      const aTime = a.created_at ? Date.parse(a.created_at) : 0;
      const bTime = b.created_at ? Date.parse(b.created_at) : 0;
      return bTime - aTime;
    })
    .map((user) => user.email as string);

  return {
    users: users.length,
    registeredUserEmails,
  };
}

export async function GET(request: Request) {
  const supabase = getSupabaseServerClient();
  const user = await userFromRequest(supabase, request.headers);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  // Server-side authorization; the list of administrators never leaves the server.
  if (!isAdminUser(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: NO_STORE });
  }

  try {
    const { users, registeredUserEmails } = await listUsersAdmin(supabase);
    const recipientProfiles = await countTable(supabase, "recipient_profiles");
    const suggestionTables = ["gift_suggestions", "ai_interactions", "ai_interaction_logs"];
    let giftSuggestions: number | null = null;
    for (const table of suggestionTables) {
      try {
        giftSuggestions = await countTable(supabase, table);
        break;
      } catch {
        // try next table
      }
    }

    return NextResponse.json(
      {
        users,
        registeredUserEmails,
        recipientProfiles,
        giftSuggestions: giftSuggestions ?? 0,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load metrics";
    console.error("Admin metrics failed", message);
    return NextResponse.json({ error: "Failed to load metrics" }, { status: 500, headers: NO_STORE });
  }
}
