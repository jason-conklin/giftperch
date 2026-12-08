import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Durable fixed-window rate limits backed by Postgres
 * (supabase/migrations/20261206140000_request_rate_limits.sql), so limits hold
 * across server instances and restarts. Fails open: if the limiter is
 * unavailable, requests are allowed and the failure is logged, so an outage
 * of the limiter never takes the feature down.
 */

export type RateLimitRule = { scope: string; limit: number; windowSeconds: number };

export const RATE_LIMITS = {
  /** Public shared profile page views, per client address. */
  profilePage: { scope: "gift-profile-page:ip", limit: 60, windowSeconds: 60 },
  /** Shared profile photo requests, per client address. */
  profileAvatar: { scope: "gift-profile-avatar:ip", limit: 120, windowSeconds: 60 },
  /** Any import API request, per client address, checked before authentication. */
  importIp: { scope: "gift-profile-import:ip", limit: 60, windowSeconds: 60 },
  /** Import attempts, per signed-in user. */
  importUser: { scope: "gift-profile-import:user", limit: 10, windowSeconds: 600 },
  /** Password reset / set-password emails, per client address. */
  passwordResetIp: { scope: "password-reset:ip", limit: 10, windowSeconds: 900 },
  /** Password reset / set-password emails, per email address (hashed). */
  passwordResetEmail: { scope: "password-reset:email", limit: 3, windowSeconds: 900 },
  /**
   * Unsubscribe POSTs. One-click unsubscribes (RFC 8058) arrive from mailbox providers' shared
   * servers, so the per-address ceiling is generous; the tight limit is per token (tokens are
   * unguessable, so this only bounds repeats).
   */
  unsubscribeIp: { scope: "notification-unsubscribe:ip", limit: 300, windowSeconds: 600 },
  unsubscribeToken: { scope: "notification-unsubscribe:token", limit: 10, windowSeconds: 600 },
  /** Automatic timezone refreshes, per signed-in user (the browser sends at most one per session). */
  timezoneSyncUser: { scope: "timezone-sync:user", limit: 20, windowSeconds: 3600 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitResult = { allowed: boolean; retryAfter: number };

/** The client address as reported by the hosting proxy (Vercel sets both headers). */
export function clientAddress(headers: Headers): string {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ? forwarded.slice(0, 64) : "unknown";
}

/** Raw addresses and ids are never stored: keys carry a keyed hash. */
function subjectKey(rule: RateLimitRule, subject: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "giftperch-rate-limit";
  const digest = createHmac("sha256", secret).update(`${rule.scope}|${subject}`).digest("base64url");
  return `${rule.scope}:${digest.slice(0, 32)}`;
}

let lastFailureLog = 0;

export async function consumeRateLimit(
  rule: RateLimitRule,
  subject: string,
): Promise<RateLimitResult> {
  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.rpc("consume_request_rate_limit", {
      p_key: subjectKey(rule, subject),
      p_limit: rule.limit,
      p_window_seconds: rule.windowSeconds,
    });
    if (error) throw error;
    const row = (Array.isArray(data) ? data[0] : data) as
      | { allowed?: boolean; retry_after?: number }
      | null;
    if (!row || typeof row.allowed !== "boolean") throw new Error("unexpected limiter reply");
    return { allowed: row.allowed, retryAfter: Math.max(1, Number(row.retry_after) || 1) };
  } catch (error) {
    const now = Date.now();
    if (now - lastFailureLog > 60_000) {
      lastFailureLog = now;
      console.error("[rate-limit] limiter unavailable; allowing request", {
        scope: rule.scope,
        code: (error as { code?: string } | null)?.code,
      });
    }
    return { allowed: true, retryAfter: 0 };
  }
}

export function tooManyRequests(retryAfter: number, body?: Record<string, unknown>) {
  return NextResponse.json(
    body ?? { error: "Too many requests. Please wait a moment and try again.", code: "rate_limited" },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfter), "Cache-Control": "private, no-store" },
    },
  );
}
