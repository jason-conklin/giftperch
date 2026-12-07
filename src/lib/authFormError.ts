/**
 * Text for an error thrown by a Supabase Auth call on the sign-in and sign-up
 * forms. Supabase's own messages for user mistakes ("Invalid login credentials",
 * "User already registered") are kept, because they are what the person needs.
 * Server timeouts and network failures arrive as AuthRetryableFetchError with an
 * empty or "{}" message, so those get a readable sentence instead.
 */

import { PASSWORD_POLICY_TEXT } from "./accountSecurity";

const UNAVAILABLE =
  "We couldn't reach our sign-in service. Please wait a moment and try again.";
const GENERIC = "Something went wrong. Please try again.";
const RATE_LIMITED = "Too many attempts. Please wait a few minutes and try again.";

type ErrorLike = { name?: unknown; message?: unknown; status?: unknown; code?: unknown };

function meaningfulText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  // An empty JSON body ("{}", "[]", "null") is what supabase-js reports for a
  // gateway timeout; it is not something to show a person. Nor is any other raw
  // JSON or HTML body (a proxy error page, a serialized object), or an
  // unusually long message.
  if (!text || /^(null|undefined)$/.test(text)) return "";
  if (/^[[{<]/.test(text) || text.length > 300) return "";
  return text;
}

export function authFormErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return GENERIC;
  const err = error as ErrorLike;
  const status = typeof err.status === "number" ? err.status : null;

  if (
    status === 429 ||
    err.code === "over_request_rate_limit" ||
    err.code === "over_email_send_rate_limit"
  ) {
    return RATE_LIMITED;
  }
  if (err.code === "weak_password") {
    const reasons = (error as { reasons?: unknown }).reasons;
    if (Array.isArray(reasons) && reasons.includes("pwned")) {
      return "That password has appeared in a known data breach. Choose a different one.";
    }
    return `That password doesn't meet the requirements. ${PASSWORD_POLICY_TEXT}`;
  }
  if (err.name === "AuthRetryableFetchError" || (status !== null && (status === 0 || status >= 500))) {
    return UNAVAILABLE;
  }

  return meaningfulText(err.message) || GENERIC;
}
