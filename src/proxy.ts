import { NextResponse, type NextRequest } from "next/server";
import { clientAddress, consumeRateLimit, RATE_LIMITS } from "@/server/rateLimit";

/**
 * Rate limits public shared gift profile pages per client address. Runs only
 * for /profile/<token> (see `config.matcher`); every other route is untouched.
 */
export async function proxy(request: NextRequest) {
  const { allowed, retryAfter } = await consumeRateLimit(
    RATE_LIMITS.profilePage,
    clientAddress(request.headers),
  );
  if (allowed) return NextResponse.next();

  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Too many requests - GiftPerch</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1f2a24"><h1 style="font-size:1.5rem">Too many requests</h1><p>You’ve opened shared gift profiles many times in a short period. Please wait a minute and try again.</p><p><a href="/" style="color:#1f5c45">Go to GiftPerch</a></p></body></html>`,
    {
      status: 429,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Retry-After": String(retryAfter),
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    },
  );
}

export const config = {
  matcher: ["/profile/:shareToken*"],
};
