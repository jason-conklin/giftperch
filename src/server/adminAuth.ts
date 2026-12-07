import type { SupabaseClient, User } from "@supabase/supabase-js";

/**
 * Server-side administrator authorization.
 *
 * Administrators are listed in the server-only environment variable
 * GIFTPERCH_ADMIN_EMAILS (comma-separated). It has no NEXT_PUBLIC_ prefix, so
 * Next.js never inlines it into browser JavaScript, and no address is kept in
 * the source code. When it is unset, nobody is an administrator (fails closed).
 *
 * A user counts as an administrator only with a confirmed email address that
 * is on the list. Client-side checks are never authorization: the browser
 * learns whether the current user is an administrator only from a server
 * response made with that user's own access token.
 */

export const ADMIN_EMAILS_ENV = "GIFTPERCH_ADMIN_EMAILS";

export function parseAdminEmails(raw: string | undefined | null): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value.includes("@")),
  );
}

type AdminCandidate = Pick<User, "email" | "email_confirmed_at"> | null | undefined;

export function isAdminUser(
  user: AdminCandidate,
  rawList: string | undefined = process.env[ADMIN_EMAILS_ENV],
): boolean {
  const email = user?.email?.trim().toLowerCase();
  if (!email || !user?.email_confirmed_at) return false;
  return parseAdminEmails(rawList).has(email);
}

/** The bearer token from an Authorization header, or null. */
export function bearerToken(headers: Headers): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization")?.trim() ?? "");
  return match ? match[1] : null;
}

/**
 * Resolves the signed-in user from the request's bearer token with Supabase
 * Auth (which verifies it). Returns null when absent or invalid.
 */
export async function userFromRequest(supabase: SupabaseClient, headers: Headers): Promise<User | null> {
  const token = bearerToken(headers);
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}
