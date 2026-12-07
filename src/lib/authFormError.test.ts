import assert from "node:assert/strict";
import test from "node:test";
import { authFormErrorMessage } from "./authFormError";

const unavailable = /couldn't reach our sign-in service/;

test("a gateway timeout with an empty JSON message reads as unavailable", () => {
  const err = Object.assign(new Error("{}"), { name: "AuthRetryableFetchError", status: 504 });
  assert.match(authFormErrorMessage(err), unavailable);
});

test("a network failure (status 0) reads as unavailable", () => {
  assert.match(authFormErrorMessage({ name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" }), unavailable);
  assert.match(authFormErrorMessage({ status: 500, message: "" }), unavailable);
});

test("rate limits get their own message", () => {
  assert.match(authFormErrorMessage({ status: 429, message: "Email rate limit exceeded" }), /Too many attempts/);
  assert.match(authFormErrorMessage({ code: "over_email_send_rate_limit", status: 400 }), /Too many attempts/);
  // Supabase's weak_password message lists raw character sets; show the policy instead.
  assert.match(
    authFormErrorMessage({ code: "weak_password", status: 422, reasons: ["characters"], message: "Password should contain at least one character of each: abc..." }),
    /upper and lower case letters, a number and a symbol/,
  );
  assert.match(authFormErrorMessage({ code: "weak_password", status: 422, reasons: ["pwned"] }), /data breach/);
});

test("Supabase's messages for user mistakes are kept", () => {
  assert.equal(authFormErrorMessage({ status: 400, message: "Invalid login credentials" }), "Invalid login credentials");
  assert.equal(authFormErrorMessage(new Error("User already registered")), "User already registered");
});

test("empty or placeholder messages fall back to a generic sentence", () => {
  for (const message of ["", "  ", "{}", "[]", "null", undefined]) {
    assert.equal(authFormErrorMessage({ status: 400, message }), "Something went wrong. Please try again.");
  }
  assert.equal(authFormErrorMessage(null), "Something went wrong. Please try again.");
  assert.equal(authFormErrorMessage("boom"), "Something went wrong. Please try again.");
});

test("raw JSON, HTML or oversized bodies are never shown", () => {
  const generic = "Something went wrong. Please try again.";
  for (const message of [
    '{"code":"unexpected_failure","msg":"pq: relation auth.users"}',
    '[{"error":"x"}]',
    "<html><body>502 Bad Gateway</body></html>",
    "x".repeat(301),
  ]) {
    assert.equal(authFormErrorMessage({ status: 400, message }), generic);
  }
  // The same bodies on a server error read as "unavailable", not as raw text.
  assert.match(
    authFormErrorMessage({ status: 502, message: "<html>Bad Gateway</html>" }),
    /couldn't reach our sign-in service/,
  );
});
