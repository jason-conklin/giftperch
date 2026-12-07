const PLACEHOLDER_ORIGIN = "https://giftperch.invalid";

/**
 * Returns `value` only when it is a same-site path such as `/profile/abc?import=1`.
 * Anything that could leave the site (absolute URLs, protocol-relative `//host`,
 * backslash tricks, control characters) or that would loop back into the auth
 * screens falls back to `fallback`.
 */
export function safeInternalPath(
  value: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (typeof value !== "string") return fallback;
  const candidate = value.trim();
  if (!candidate || candidate.length > 2048) return fallback;
  if (!candidate.startsWith("/")) return fallback;
  if (candidate.startsWith("//") || candidate.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(candidate)) return fallback;

  let url: URL;
  try {
    url = new URL(candidate, PLACEHOLDER_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) return fallback;
  if (url.pathname === "/auth" || url.pathname.startsWith("/auth/")) return fallback;

  return `${url.pathname}${url.search}${url.hash}`;
}

/** Builds `/auth/<page>?redirect=<path>` for a same-site return path. */
export function buildAuthHref(
  page: "login" | "signup",
  returnTo: string | null | undefined,
): string {
  const safe = safeInternalPath(returnTo, "");
  // Slashes stay readable (they are valid in a query value), which keeps the
  // default `/auth/login?redirect=/dashboard` identical to earlier releases.
  return safe
    ? `/auth/${page}?redirect=${encodeURIComponent(safe).replace(/%2F/gi, "/")}`
    : `/auth/${page}`;
}
