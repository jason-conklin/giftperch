/**
 * What a Supabase Auth email link (or OAuth callback) put in the address bar when
 * the page loaded.
 *
 * With the implicit flow, Supabase's /verify endpoint redirects to
 * `<redirect_to>#access_token=...&type=<signup|magiclink|recovery|invite|email_change>`,
 * or to `<redirect_to>#error=...&error_code=otp_expired&...` when the link is
 * expired, invalid or already used. supabase-js consumes and clears that fragment
 * shortly after the client is created, so it is read once, before the client
 * exists (see supabaseClient.ts), and only these non-secret fields are kept:
 * never the tokens themselves.
 */

export type AuthLinkType = "signup" | "magiclink" | "recovery" | "invite" | "email_change" | "unknown";

export type AuthRedirectInfo = {
  /** The link type Supabase reported, when the URL carried a session. */
  type: AuthLinkType | null;
  /** True when the URL carried a session (access_token) from a link or callback. */
  hasSession: boolean;
  /** Supabase's error code (for example otp_expired), when the link failed. */
  errorCode: string | null;
};

export const NO_AUTH_REDIRECT: AuthRedirectInfo = Object.freeze({
  type: null,
  hasSession: false,
  errorCode: null,
});

const KNOWN_TYPES: ReadonlySet<string> = new Set([
  "signup",
  "magiclink",
  "recovery",
  "invite",
  "email_change",
]);

/** Error codes are shown to people only through `authLinkErrorMessage`, never raw. */
const SAFE_ERROR_CODE = /^[a-z0-9_]{1,64}$/;

/** Parses the auth-related, non-secret parts of a URL (fragment first, then query). */
export function parseAuthRedirect(href: string | null | undefined): AuthRedirectInfo {
  if (!href) return NO_AUTH_REDIRECT;
  let url: URL;
  try {
    url = new URL(href, "https://giftperch.invalid");
  } catch {
    return NO_AUTH_REDIRECT;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const query = url.searchParams;
  const read = (key: string) => hash.get(key) ?? null;

  const hasSession = Boolean(read("access_token"));
  const rawType = read("type") ?? (hasSession ? query.get("type") : null);
  const type: AuthLinkType | null = hasSession
    ? rawType && KNOWN_TYPES.has(rawType)
      ? (rawType as AuthLinkType)
      : "unknown"
    : null;

  // Errors from /verify arrive in the fragment; some flows put them in the query.
  const hasError = Boolean(
    hash.get("error") || hash.get("error_code") || query.get("error_code") || query.get("error"),
  );
  let errorCode: string | null = null;
  if (hasError) {
    const raw = (hash.get("error_code") ?? query.get("error_code") ?? hash.get("error") ?? query.get("error") ?? "")
      .trim()
      .toLowerCase();
    errorCode = SAFE_ERROR_CODE.test(raw) ? raw : "unknown_error";
  }

  return { type, hasSession, errorCode };
}

/**
 * Where to send someone who arrived from an email link, given what the link was
 * for. `returnPath` must already be a safe same-site path (safeInternalPath).
 *
 * - recovery: always the reset page, so a recovery session is never sent
 *   somewhere it could be used without choosing a new password first.
 * - email_change: Settings, where the account email is shown.
 * - signup / magiclink / invite (and unknown): the return path, else the dashboard.
 */
export function destinationAfterAuthLink(
  type: AuthLinkType | null,
  returnPath: string | null | undefined,
): string {
  if (type === "recovery") {
    return returnPath && returnPath !== "/dashboard"
      ? `/auth/reset-password?next=${encodeURIComponent(returnPath)}`
      : "/auth/reset-password";
  }
  if (type === "email_change") return "/settings";
  return returnPath || "/dashboard";
}

/**
 * A readable message for a failed email link. Supabase's own description is not
 * shown: it is attacker-editable text in the URL.
 */
export function authLinkErrorMessage(errorCode: string | null | undefined): string | null {
  if (!errorCode) return null;
  if (errorCode === "otp_expired") {
    return "That email link has expired or was already used. Sign in below, or request a new link.";
  }
  if (errorCode === "access_denied" || errorCode === "otp_disabled" || errorCode === "bad_code_verifier") {
    return "That email link isn't valid anymore. Sign in below, or request a new link.";
  }
  return "We couldn't complete sign-in from that link. Sign in below, or request a new link.";
}
