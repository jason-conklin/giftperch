import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import {
  importErrorCodeFrom,
  importErrorMessage,
  isPlausibleShareToken,
  type GiftProfileImportErrorCode,
} from "@/lib/selfProfileSharing";
import { validateRecipientBudgets } from "@/lib/recipientRecommendationContext";
import {
  copySharedAvatarToImporter,
  findSharedSourceProfile,
  getUserScopedSupabaseClient,
} from "@/server/giftProfiles/sharedGiftProfiles";
import {
  clientAddress,
  consumeRateLimit,
  RATE_LIMITS,
  tooManyRequests,
} from "@/server/rateLimit";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ shareToken: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const MAX_BODY_BYTES = 4096;

function invalidRequest(status = 400) {
  return NextResponse.json(
    { error: "We couldn’t read that request. Please refresh and try again.", code: "invalid_request" },
    { status, headers: NO_STORE },
  );
}

/** Per-address limit, checked before any authentication or database work. */
async function limitByAddress(request: NextRequest) {
  const { allowed, retryAfter } = await consumeRateLimit(
    RATE_LIMITS.importIp,
    clientAddress(request.headers),
  );
  return allowed ? null : tooManyRequests(retryAfter);
}

const STATUS_BY_CODE: Record<GiftProfileImportErrorCode, number> = {
  not_authenticated: 401,
  profile_unavailable: 404,
  own_profile: 409,
  invalid_relationship: 422,
  invalid_budget: 422,
  unknown: 500,
};

function errorResponse(code: GiftProfileImportErrorCode, name?: string) {
  return NextResponse.json(
    { error: importErrorMessage(code, name), code },
    { status: STATUS_BY_CODE[code], headers: NO_STORE },
  );
}

function bearerToken(request: NextRequest) {
  const header = request.headers.get("authorization") ?? "";
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

async function authenticate(request: NextRequest) {
  const accessToken = bearerToken(request);
  if (!accessToken) return null;
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser(accessToken);
  return user ? { user, accessToken, supabase } : null;
}

/**
 * Import status for the signed-in viewer: whether this is their own profile,
 * whether they already imported it, and recipients with the same name.
 * Never returns the source profile's identifiers.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const { shareToken } = await context.params;
  if (!isPlausibleShareToken(shareToken)) return errorResponse("profile_unavailable");
  const limited = await limitByAddress(request);
  if (limited) return limited;

  const auth = await authenticate(request);
  if (!auth) return errorResponse("not_authenticated");
  const { user, supabase } = auth;

  const { source, error } = await findSharedSourceProfile(supabase, shareToken);
  if (error) return errorResponse("unknown");
  if (!source) return errorResponse("profile_unavailable");

  if (source.user_id === user.id) {
    return NextResponse.json(
      { isOwnProfile: true, existingRecipient: null, nameMatches: [] },
      { headers: NO_STORE },
    );
  }

  const [{ data: existing }, { data: recipients }] = await Promise.all([
    supabase
      .from("recipient_profiles")
      .select("id, name")
      .eq("user_id", user.id)
      .eq("imported_from_profile_id", source.id)
      .maybeSingle(),
    supabase
      .from("recipient_profiles")
      .select("id, name")
      .eq("user_id", user.id)
      .eq("is_self", false)
      .limit(1000),
  ]);

  const normalizeName = (value: string) =>
    value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const sourceName = normalizeName(source.name);
  const nameMatches = (recipients ?? [])
    .filter((item) => item.id !== existing?.id && normalizeName(item.name ?? "") === sourceName)
    .slice(0, 3);

  return NextResponse.json(
    {
      isOwnProfile: false,
      existingRecipient: existing ?? null,
      nameMatches,
    },
    { headers: NO_STORE },
  );
}

type ImportBody = {
  relationship?: unknown;
  petType?: unknown;
  giftBudgetMin?: unknown;
  giftBudgetMax?: unknown;
  annualBudget?: unknown;
};

const asText = (value: unknown) => (typeof value === "string" ? value : "");
const asNumberText = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : typeof value === "string"
      ? value
      : "";

/** Creates the importer's own, independent copy of a shared gift profile. */
export async function POST(request: NextRequest, context: RouteContext) {
  const { shareToken } = await context.params;
  if (!isPlausibleShareToken(shareToken)) return errorResponse("profile_unavailable");
  const limited = await limitByAddress(request);
  if (limited) return limited;

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_BODY_BYTES) return invalidRequest(413);

  const auth = await authenticate(request);
  if (!auth) return errorResponse("not_authenticated");
  const { user, accessToken, supabase } = auth;

  const userLimit = await consumeRateLimit(RATE_LIMITS.importUser, user.id);
  if (!userLimit.allowed) {
    return tooManyRequests(userLimit.retryAfter, {
      error: "You’ve added several profiles in a short time. Please wait a few minutes and try again.",
      code: "rate_limited",
    });
  }

  let body: ImportBody;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return invalidRequest(413);
    const parsed: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return invalidRequest();
    body = parsed as ImportBody;
  } catch {
    return invalidRequest();
  }

  const relationship = asText(body.relationship).trim();
  const petType = asText(body.petType).trim();
  if (relationship.length > 60 || petType.length > 60) {
    return errorResponse("invalid_relationship");
  }
  const budgets = validateRecipientBudgets({
    minimum: asNumberText(body.giftBudgetMin),
    maximum: asNumberText(body.giftBudgetMax),
    annual: asNumberText(body.annualBudget),
  });
  if (budgets.error) return errorResponse("invalid_budget");

  const userClient = getUserScopedSupabaseClient(accessToken);
  const { data, error } = await userClient.rpc("import_shared_gift_profile", {
    p_share_token: shareToken,
    p_relationship: relationship || null,
    p_pet_type: relationship === "Pet" ? petType || null : null,
    p_gift_budget_min: budgets.minimum,
    p_gift_budget_max: budgets.maximum,
    p_annual_budget: budgets.annual,
  });

  if (error) {
    const code = importErrorCodeFrom(error.message);
    if (code === "unknown") {
      console.error("[gift-profiles] import failed", error.code);
    }
    return errorResponse(code);
  }

  const result = Array.isArray(data) ? data[0] : data;
  if (!result?.recipient_id) return errorResponse("unknown");

  let avatarCopied = false;
  if (!result.already_imported) {
    const { source } = await findSharedSourceProfile(supabase, shareToken);
    if (source?.avatar_url) {
      avatarCopied = Boolean(
        await copySharedAvatarToImporter(
          supabase,
          userClient,
          source.avatar_url,
          user.id,
          result.recipient_id,
        ),
      );
    }
  }

  return NextResponse.json(
    {
      recipientId: result.recipient_id as string,
      recipientName: result.recipient_name as string,
      alreadyImported: Boolean(result.already_imported),
      avatarCopied,
    },
    { status: result.already_imported ? 200 : 201, headers: NO_STORE },
  );
}
