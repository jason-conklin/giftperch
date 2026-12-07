import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { looksLikeEmail } from "@/lib/accountSecurity";
import { safeInternalPath } from "@/lib/safeRedirect";
import {
  clientAddress,
  consumeRateLimit,
  RATE_LIMITS,
  tooManyRequests,
} from "@/server/rateLimit";

/**
 * Sends a Supabase Auth password recovery email ("Forgot password?", and "Set
 * password" for accounts that signed up with Google). Supabase owns the token,
 * the email and the link check; this route only adds rate limits and a fixed
 * return page.
 *
 * The response never says whether an account exists for the address.
 */

const GENERIC_OK = {
  ok: true,
  message:
    "If an account exists for that email, we've sent a link to reset your password. Check your inbox and spam folder.",
};

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const address = clientAddress(request.headers);
  const ipLimit = await consumeRateLimit(RATE_LIMITS.passwordResetIp, address);
  if (!ipLimit.allowed) return tooManyRequests(ipLimit.retryAfter);

  let body: { email?: unknown; next?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    // Falls through to the email check below.
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!looksLikeEmail(email)) {
    return NextResponse.json(
      { error: "Enter a valid email address.", code: "invalid_email" },
      { status: 400, headers: NO_STORE },
    );
  }

  const emailLimit = await consumeRateLimit(RATE_LIMITS.passwordResetEmail, email);
  if (!emailLimit.allowed) {
    // Same reply as a send, so the limit itself reveals nothing about the account.
    return NextResponse.json(GENERIC_OK, { headers: NO_STORE });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return NextResponse.json(
      { error: "Password reset is unavailable right now.", code: "unavailable" },
      { status: 503, headers: NO_STORE },
    );
  }

  // The reset page, on this site only. Supabase also checks it against the
  // project's redirect allowlist; a return path is kept for flows such as
  // importing a shared gift profile.
  const next = safeInternalPath(typeof body.next === "string" ? body.next : null, "");
  const redirectTo = new URL("/auth/reset-password", request.nextUrl.origin);
  if (next) redirectTo.searchParams.set("next", next);

  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: redirectTo.toString(),
  });

  if (error) {
    // Every failure gets the same reply as a send. Supabase also throttles
    // emails per address, and only for addresses that have an account, so
    // reporting that limit would reveal whether the account exists.
    console.error("[password-reset] recovery email request failed", {
      status: error.status,
      code: error.code,
    });
  }

  return NextResponse.json(GENERIC_OK, { headers: NO_STORE });
}
