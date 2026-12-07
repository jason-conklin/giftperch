import assert from "node:assert/strict";
import test from "node:test";
import {
  accessTokenMethods,
  estimatePasswordStrength,
  isRecentEmailLinkSession,
  isRecoveryArrival,
  isEmailVerified,
  looksLikeEmail,
  newPasswordError,
  PASSWORD_POLICY_TEXT,
  passwordRequirements,
  passwordUpdateErrorMessage,
  recoveryLinkError,
  signInMethods,
} from "./accountSecurity";

test("sign-in methods come from the identity list", () => {
  assert.deepEqual(signInMethods({ identities: [{ provider: "email" }] }), { email: true, google: false });
  assert.deepEqual(signInMethods({ identities: [{ provider: "google" }] }), { email: false, google: true });
  assert.deepEqual(
    signInMethods({ identities: [{ provider: "email" }, { provider: "google" }] }),
    { email: true, google: true },
  );
  assert.deepEqual(
    signInMethods({ identities: [], app_metadata: { provider: "email", providers: ["email", "google"] } }),
    { email: true, google: true },
  );
  assert.deepEqual(signInMethods(null), { email: false, google: false });
});

test("email verification reads email_confirmed_at", () => {
  assert.equal(isEmailVerified({ email_confirmed_at: "2026-01-01T00:00:00Z" }), true);
  assert.equal(isEmailVerified({ email_confirmed_at: null }), false);
});

test("new password checks", () => {
  assert.equal(newPasswordError("", ""), "Enter a new password.");
  assert.match(newPasswordError("short1", "short1") ?? "", /at least 8/);
  assert.match(newPasswordError("lettersonly", "lettersonly") ?? "", /upper and lower case/);
  assert.match(newPasswordError("x".repeat(60) + "1".repeat(20), "") ?? "", /at most 72/);
  assert.match(
    newPasswordError("Me1@example.com", "Me1@example.com", { email: "ME1@example.com" }) ?? "",
    /email address/,
  );
  assert.match(
    newPasswordError("Same-pass-1", "Same-pass-1", { currentPassword: "Same-pass-1" }) ?? "",
    /different/,
  );
  assert.equal(newPasswordError("Good-pass-1", ""), "Confirm your new password.");
  assert.equal(newPasswordError("Good-pass-1", "Good-pass-2"), "The passwords don't match.");
  assert.equal(newPasswordError("Good-pass-1", "Good-pass-1", { currentPassword: "Old-pass-1" }), null);
});

test("requirements mirror the production Supabase policy (lower, upper, digit, symbol, 8+)", () => {
  const allMet = (password: string) => passwordRequirements(password).every((rule) => rule.met);
  // Accepted by Supabase's lower_upper_letters_digits_symbols policy.
  assert.equal(allMet("Good-pass-1"), true);
  assert.equal(allMet("Abcdefg1!"), true);
  assert.equal(allMet("Abcdef1`"), true);
  // Rejected by Supabase: each misses one required set, or is too short.
  assert.equal(allMet("good-pass-1"), false); // no upper case
  assert.equal(allMet("GOOD-PASS-1"), false); // no lower case
  assert.equal(allMet("Good-pass-x"), false); // no digit
  assert.equal(allMet("Goodpass11"), false); // no symbol
  assert.equal(allMet("Good pass 1"), false); // a space is not one of Supabase's symbols
  assert.equal(allMet("Goodpass1£"), false); // nor is a non-ASCII symbol
  assert.equal(allMet("Go-od1"), false); // too short
  for (const rejected of ["good-pass-1", "Goodpass11", "Good pass 1"]) {
    assert.notEqual(newPasswordError(rejected, rejected), null, rejected);
  }
  // The strength meter never rates a policy-failing password above "Weak".
  assert.equal(estimatePasswordStrength("averyveryverylongpassphrase1").label, "Weak");
  assert.equal(estimatePasswordStrength("Tr4il-Mix-Coffee-77").label, "Strong");
  assert.match(PASSWORD_POLICY_TEXT, /upper and lower case letters, a number and a symbol/);
});

test("strength estimate", () => {
  assert.equal(estimatePasswordStrength("").score, 0);
  assert.equal(estimatePasswordStrength("abc").label, "Too short");
  assert.equal(estimatePasswordStrength("aaaaaaaaaaaa").label, "Weak");
  assert.ok(estimatePasswordStrength("Tr4il-Mix-Coffee-77").score >= 3);
});

test("server errors become safe, friendly text", () => {
  assert.match(passwordUpdateErrorMessage({ code: "weak_password", reasons: ["pwned"] }), /breach/);
  assert.match(passwordUpdateErrorMessage({ code: "weak_password", reasons: ["length"] }), /too weak/);
  assert.match(passwordUpdateErrorMessage({ code: "same_password" }), /different/);
  assert.match(passwordUpdateErrorMessage({ code: "current_password_invalid" }), /incorrect/);
  assert.match(passwordUpdateErrorMessage({ code: "reauthentication_needed" }), /sign in again/);
  assert.match(passwordUpdateErrorMessage({ status: 429 }), /Too many/);
  const generic = passwordUpdateErrorMessage({ message: "pq: relation auth.users does not exist" });
  assert.equal(generic, "We couldn't update your password. Please try again.");
});

test("email shape check", () => {
  assert.equal(looksLikeEmail("a@b.co"), true);
  assert.equal(looksLikeEmail("not an email"), false);
});

test("only a recent email-link session counts for a reset", () => {
  const token = (payload: object) =>
    `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
  const now = Date.UTC(2026, 11, 6, 12);
  const at = (minutesAgo: number) => Math.floor(now / 1000) - minutesAgo * 60;
  assert.deepEqual(accessTokenMethods(token({ amr: [{ method: "otp", timestamp: 5 }] })), [
    { method: "otp", timestamp: 5 },
  ]);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "otp", timestamp: at(2) }] }), now), true);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "recovery", timestamp: at(2) }] }), now), true);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "otp", timestamp: at(90) }] }), now), false);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "password", timestamp: at(1) }] }), now), false);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "oauth", timestamp: at(1) }] }), now), false);
  assert.equal(isRecentEmailLinkSession(token({ amr: [{ method: "otp" }] }), now), false);
  assert.equal(isRecentEmailLinkSession("garbage", now), false);
  assert.equal(isRecentEmailLinkSession(null, now), false);
});

test("a magic-link or signup session never qualifies as a recovery", () => {
  const token = (payload: object) =>
    `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
  const now = Date.UTC(2026, 11, 6, 12);
  const recentOtp = token({ amr: [{ method: "otp", timestamp: Math.floor(now / 1000) - 120 }] });
  const oldOtp = token({ amr: [{ method: "otp", timestamp: Math.floor(now / 1000) - 7200 }] });
  const password = token({ amr: [{ method: "password", timestamp: Math.floor(now / 1000) - 60 }] });

  // Genuine recovery arrival with a fresh email-link session.
  assert.equal(isRecoveryArrival({ type: "recovery", hasSession: true }, recentOtp, now), true);
  // Same fresh "otp" session, but the link was a magic link / signup / invite.
  assert.equal(isRecoveryArrival({ type: "magiclink", hasSession: true }, recentOtp, now), false);
  assert.equal(isRecoveryArrival({ type: "signup", hasSession: true }, recentOtp, now), false);
  assert.equal(isRecoveryArrival({ type: "invite", hasSession: true }, recentOtp, now), false);
  assert.equal(isRecoveryArrival({ type: "unknown", hasSession: true }, recentOtp, now), false);
  // No link in the URL at all: an existing session opening the page directly.
  assert.equal(isRecoveryArrival({ type: null, hasSession: false }, recentOtp, now), false);
  assert.equal(isRecoveryArrival(null, recentOtp, now), false);
  // A recovery label cannot rescue a stale or non-email session.
  assert.equal(isRecoveryArrival({ type: "recovery", hasSession: true }, oldOtp, now), false);
  assert.equal(isRecoveryArrival({ type: "recovery", hasSession: true }, password, now), false);
  assert.equal(isRecoveryArrival({ type: "recovery", hasSession: false }, recentOtp, now), false);
});

test("the recovery check routes screens; it is not proof of a recovery email", () => {
  // Regression guard for the documented boundary. A magic-link session relabelled
  // type=recovery looks exactly like a genuine recovery to the client, because
  // Supabase gives both the same "otp" amr and accepts a magic-link token as type=recovery.
  // Verified against GoTrue v2.199.0 (production's version) on an isolated stack.
  // So isRecoveryArrival must stay a UI decision and never gate a privilege.
  const token = (payload: object) =>
    `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
  const now = Date.UTC(2026, 11, 7, 12);
  const magicLinkSession = token({ amr: [{ method: "otp", timestamp: Math.floor(now / 1000) - 30 }] });
  const relabelled = { type: "recovery", hasSession: true };
  assert.equal(isRecoveryArrival(relabelled, magicLinkSession, now), true);
  // The unsigned-looking test token shows the helper never verifies signatures:
  // only Supabase does, on every request.
  assert.deepEqual(accessTokenMethods(magicLinkSession).map((m) => m.method), ["otp"]);
  // A PKCE-style "recovery" amr (not used by this app's implicit flow) is treated the same way.
  const pkceRecovery = token({ amr: [{ method: "recovery", timestamp: Math.floor(now / 1000) - 30 }] });
  assert.equal(isRecoveryArrival(relabelled, pkceRecovery, now), true);
  // Clock skew: a token "from the future" beyond five minutes is rejected.
  const future = token({ amr: [{ method: "otp", timestamp: Math.floor(now / 1000) + 600 }] });
  assert.equal(isRecoveryArrival(relabelled, future, now), false);
});

test("link errors from the URL", () => {
  assert.equal(
    recoveryLinkError("#error=access_denied&error_code=otp_expired&error_description=x", ""),
    "otp_expired",
  );
  assert.equal(recoveryLinkError("", "?error=access_denied"), "access_denied");
  assert.equal(recoveryLinkError("#access_token=a&type=recovery", ""), null);
});
