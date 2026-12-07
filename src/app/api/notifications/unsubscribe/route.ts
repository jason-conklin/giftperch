import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { applyUnsubscribe, type UnsubscribeScope } from "@/server/notifications/unsubscribe";
import { isWellFormedUnsubscribeToken } from "@/server/notifications/unsubscribeToken";
import { clientAddress, consumeRateLimit, RATE_LIMITS, tooManyRequests } from "@/server/rateLimit";

/**
 * Unsubscribe from optional notification emails, without signing in.
 *
 * GET  never changes anything (link scanners and previews open links): it redirects to the
 *      /unsubscribe confirmation page.
 * POST changes preferences:
 *      - RFC 8058 one-click (List-Unsubscribe-Post), body "List-Unsubscribe=One-Click":
 *        turns off the kind of email the token came from. Replies 200.
 *      - the confirmation page's form, body "token=...&scope=kind|all": redirects to the result.
 * Only optional notification preferences can change. Account and security emails don't use
 * these preferences. Tokens are opaque; replies never say whose token it was.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

function pageUrl(request: Request, path: string) {
  return new URL(path, request.url);
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const target = isWellFormedUnsubscribeToken(token)
    ? `/unsubscribe?token=${encodeURIComponent(token)}`
    : "/unsubscribe";
  return NextResponse.redirect(pageUrl(request, target), { status: 303, headers: NO_STORE });
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/x-www-form-urlencoded") && !contentType.includes("multipart/form-data")) {
    return NextResponse.json({ error: "Unsupported request." }, { status: 415, headers: NO_STORE });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Unsupported request." }, { status: 400, headers: NO_STORE });
  }

  const oneClick = form.get("List-Unsubscribe") === "One-Click";
  const token = new URL(request.url).searchParams.get("token") ?? form.get("token");
  const rawScope = form.get("scope");
  const scope: UnsubscribeScope = rawScope === "all" ? "all" : "kind";
  if (!oneClick && rawScope !== "kind" && rawScope !== "all") {
    return NextResponse.json({ error: "Unsupported request." }, { status: 400, headers: NO_STORE });
  }

  const busy = (retryAfter: number) =>
    oneClick
      ? tooManyRequests(retryAfter)
      : NextResponse.redirect(pageUrl(request, "/unsubscribe/done?result=busy"), { status: 303, headers: NO_STORE });
  const ipLimit = await consumeRateLimit(RATE_LIMITS.unsubscribeIp, clientAddress(request.headers));
  if (!ipLimit.allowed) return busy(ipLimit.retryAfter);
  if (isWellFormedUnsubscribeToken(token)) {
    const tokenLimit = await consumeRateLimit(RATE_LIMITS.unsubscribeToken, token);
    if (!tokenLimit.allowed) return busy(tokenLimit.retryAfter);
  }

  let outcome;
  try {
    outcome = await applyUnsubscribe(getSupabaseServerClient(), token, oneClick ? "kind" : scope);
  } catch (error) {
    console.error("[unsubscribe] failed", { message: (error as Error).message });
    if (oneClick) {
      return new NextResponse("Something went wrong. Please try again later.", { status: 503, headers: NO_STORE });
    }
    return NextResponse.redirect(pageUrl(request, "/unsubscribe/done?result=error"), { status: 303, headers: NO_STORE });
  }

  if (oneClick) {
    if (outcome.status === "unsubscribed") {
      return new NextResponse("You have been unsubscribed.", { status: 200, headers: NO_STORE });
    }
    return new NextResponse("This unsubscribe link is invalid or has expired.", {
      status: outcome.status === "expired" ? 410 : 404,
      headers: NO_STORE,
    });
  }

  const result =
    outcome.status === "unsubscribed"
      ? `result=unsubscribed&kind=${outcome.kind}&scope=${outcome.scope}`
      : `result=${outcome.status}`;
  return NextResponse.redirect(pageUrl(request, `/unsubscribe/done?${result}`), { status: 303, headers: NO_STORE });
}
