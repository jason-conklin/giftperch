/**
 * Pure helpers for the account security UI (Settings > Account information, the
 * password dialog, and the forgot/reset password pages). Nothing here stores,
 * logs or measures a saved password: functions only look at what the person is
 * typing right now, and at non-secret facts Supabase Auth reports about the user.
 */

/**
 * The app's floor for new passwords. Supabase Auth enforces its own project policy
 * on top (minimum length, required characters, leaked-password checks), and those
 * server errors are shown when they apply.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt only uses the first 72 bytes.

export type PasswordStatus = "set" | "not_set" | "unknown";

type IdentityLike = { provider?: string | null } | null | undefined;
type UserLike = {
  email?: string | null;
  email_confirmed_at?: string | null;
  identities?: ReadonlyArray<IdentityLike> | null;
  app_metadata?: { provider?: unknown; providers?: unknown } | null;
};

export type SignInMethods = {
  /** An email identity exists (password and/or email links). */
  email: boolean;
  google: boolean;
};

/** Which sign-in methods are linked to the account, from Supabase's identity list. */
export function signInMethods(user: UserLike | null | undefined): SignInMethods {
  const providers = new Set<string>();
  for (const identity of user?.identities ?? []) {
    if (identity?.provider) providers.add(identity.provider);
  }
  // Fall back to app_metadata when identities were not included in the session.
  if (!providers.size) {
    const listed = user?.app_metadata?.providers;
    if (Array.isArray(listed)) listed.forEach((p) => typeof p === "string" && providers.add(p));
    const primary = user?.app_metadata?.provider;
    if (typeof primary === "string") providers.add(primary);
  }
  return { email: providers.has("email"), google: providers.has("google") };
}

export function isEmailVerified(user: UserLike | null | undefined): boolean {
  return Boolean(user?.email_confirmed_at);
}

export type PasswordStrength = {
  /** 0 (empty) to 4 (strong). */
  score: 0 | 1 | 2 | 3 | 4;
  label: "" | "Too short" | "Weak" | "Fair" | "Good" | "Strong";
};

/** A simple, local strength estimate for the password being typed. Never sent anywhere. */
export function estimatePasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: "" };
  if (password.length < PASSWORD_MIN_LENGTH) return { score: 1, label: "Too short" };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  const repetitive = /^(.)\1+$/.test(password) || /^(?:0123|1234|abcd|qwer|pass)/i.test(password);
  let points = classes;
  if (password.length >= 12) points += 1;
  if (password.length >= 16) points += 1;
  if (repetitive) points = Math.min(points, 1);
  // Never rate a password the server policy would reject as better than "Weak".
  if (!passwordRequirements(password).every((rule) => rule.met)) points = Math.min(points, 1);
  if (points <= 1) return { score: 1, label: "Weak" };
  if (points === 2) return { score: 2, label: "Fair" };
  if (points <= 4) return { score: 3, label: "Good" };
  return { score: 4, label: "Strong" };
}

export type PasswordRequirement = { id: string; label: string; met: boolean };

/**
 * The symbols Supabase Auth accepts for its "lowercase, uppercase, digits and
 * symbols" password policy (the project's setting). Supabase checks that the
 * password contains at least one character from each set, so a space or a
 * non-ASCII symbol does not count as a symbol.
 */
export const PASSWORD_SYMBOLS = "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";

const hasAny = (password: string, characters: string) =>
  [...characters].some((character) => password.includes(character));

/** Mirrors the production Supabase Auth password policy (Authentication > Providers > Email). */
export function passwordRequirements(password: string): PasswordRequirement[] {
  return [
    {
      id: "length",
      label: `At least ${PASSWORD_MIN_LENGTH} characters`,
      met: password.length >= PASSWORD_MIN_LENGTH,
    },
    {
      id: "case",
      label: "Upper and lower case letters",
      met: /[a-z]/.test(password) && /[A-Z]/.test(password),
    },
    { id: "digit", label: "A number", met: /[0-9]/.test(password) },
    { id: "symbol", label: "A symbol, such as ! ? # or -", met: hasAny(password, PASSWORD_SYMBOLS) },
  ];
}

/** One sentence describing the password policy, for forms without the checklist. */
export const PASSWORD_POLICY_TEXT = `Use at least ${PASSWORD_MIN_LENGTH} characters, with upper and lower case letters, a number and a symbol.`;

/**
 * Checks a new password and its confirmation before anything is sent to Supabase.
 * Returns a message for the person, or null when it can be submitted.
 */
export function newPasswordError(
  password: string,
  confirmation: string,
  options: { currentPassword?: string; email?: string | null } = {},
): string | null {
  if (!password) return "Enter a new password.";
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_LENGTH) {
    return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (!passwordRequirements(password).every((rule) => rule.met)) {
    return "Include upper and lower case letters, a number and a symbol.";
  }
  const email = options.email?.trim().toLowerCase();
  if (email && password.toLowerCase() === email) {
    return "Don't use your email address as your password.";
  }
  if (options.currentPassword !== undefined && password === options.currentPassword) {
    return "Choose a password that's different from your current one.";
  }
  if (!confirmation) return "Confirm your new password.";
  if (password !== confirmation) return "The passwords don't match.";
  return null;
}

type AuthErrorLike = { code?: string | null; status?: number | null; message?: string | null; reasons?: unknown };

/**
 * Friendly text for a Supabase Auth error from a password update. Raw server
 * messages are never shown, so no auth internals leak into the UI.
 */
export function passwordUpdateErrorMessage(error: AuthErrorLike | null | undefined): string {
  const code = error?.code ?? "";
  switch (code) {
    case "weak_password": {
      const reasons = Array.isArray(error?.reasons) ? (error.reasons as string[]) : [];
      if (reasons.includes("pwned")) {
        return "That password has appeared in a known data breach. Choose a different one.";
      }
      if (reasons.includes("characters")) {
        return `That password doesn't meet the requirements. ${PASSWORD_POLICY_TEXT}`;
      }
      return "That password is too weak. Choose a longer, less common password.";
    }
    case "same_password":
      return "Choose a password that's different from your current one.";
    case "invalid_credentials":
    case "current_password_mismatch":
    case "current_password_invalid":
      return "Your current password is incorrect.";
    case "reauthentication_needed":
    case "reauthentication_not_valid":
    case "current_password_required":
      return "For your security, please sign in again and then retry.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
    case "bad_jwt":
    case "user_not_found":
      return "Your session has ended. Please sign in again.";
  }
  if (error?.status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (error?.status === 422 && /password/i.test(error?.message ?? "")) {
    return "That password doesn't meet the requirements. Choose a stronger password.";
  }
  return "We couldn't update your password. Please try again.";
}

/** A deliberately loose email check for forms; Supabase does the real validation. */
export function looksLikeEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

type AuthMethod = { method: string; timestamp: number };

/**
 * Reads the authentication methods (`amr`) from a Supabase access token. The
 * token's signature was checked by Supabase when the session was issued and is
 * checked again on every request; this only decides which screen to show.
 * Returns [] for anything unreadable.
 */
export function accessTokenMethods(accessToken: string | null | undefined): AuthMethod[] {
  if (!accessToken) return [];
  const payload = accessToken.split(".")[1];
  if (!payload) return [];
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = JSON.parse(
      typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("utf8"),
    ) as { amr?: Array<{ method?: unknown; timestamp?: unknown }> };
    return (json.amr ?? []).flatMap((entry) =>
      typeof entry?.method === "string"
        ? [{ method: entry.method, timestamp: typeof entry.timestamp === "number" ? entry.timestamp : 0 }]
        : [],
    );
  } catch {
    return [];
  }
}

/** How long after opening an email link the reset form accepts that session. */
export const EMAIL_LINK_SESSION_MAX_AGE_SECONDS = 60 * 60;

/**
 * True when the session was created by an email link within the allowed window
 * ("otp", which Supabase uses for magic-link, signup and recovery links alike, or
 * "recovery"). An ordinary password or Google session does not qualify. This is
 * NOT enough on its own to open the reset form: use isRecoveryArrival, which also
 * requires that the link was a recovery link.
 */
export function isRecentEmailLinkSession(
  accessToken: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const now = Math.floor(nowMs / 1000);
  return accessTokenMethods(accessToken).some(
    ({ method, timestamp }) =>
      (method === "otp" || method === "recovery") &&
      timestamp > 0 &&
      now - timestamp <= EMAIL_LINK_SESSION_MAX_AGE_SECONDS &&
      timestamp - now <= 300,
  );
}

/**
 * True only when this page load arrived straight from a link labelled as a
 * password *recovery* link (`type=recovery` in the redirect fragment) and the
 * resulting session is a recent email-link session.
 *
 * This chooses which screen to show. It is not authorization, and must never be
 * used to grant anything:
 * - The access token alone cannot prove a recovery. Supabase records
 *   magic-link, signup-confirmation and recovery sessions with the same "otp"
 *   method.
 * - The fragment `type` is set by the URL. A magic-link token presented as
 *   `type=recovery` verifies as one, because Supabase stores both in the same
 *   column.
 *
 * Supabase Auth itself lets any such session set a password without the
 * current one (IsRecovery), because every one of them proves control of the
 * account's inbox.
 */
export function isRecoveryArrival(
  arrival: { type: string | null; hasSession: boolean } | null | undefined,
  accessToken: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!arrival?.hasSession || arrival.type !== "recovery") return false;
  return isRecentEmailLinkSession(accessToken, nowMs);
}

/** Reads an auth error that Supabase put in the URL after a failed email link. */
export function recoveryLinkError(hash: string, search: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  const code = params.get("error_code") ?? query.get("error_code");
  const error = params.get("error") ?? query.get("error");
  if (!code && !error) return null;
  return code ?? error;
}
