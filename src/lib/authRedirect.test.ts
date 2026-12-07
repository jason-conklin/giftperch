import assert from "node:assert/strict";
import test from "node:test";
import {
  authLinkErrorMessage,
  destinationAfterAuthLink,
  parseAuthRedirect,
} from "./authRedirect";

const SITE = "https://www.giftperch.com";

test("reads the link type from an implicit-flow fragment, never the tokens", () => {
  const info = parseAuthRedirect(
    `${SITE}/auth/login#access_token=AAA&expires_in=3600&refresh_token=RRR&token_type=bearer&type=signup`,
  );
  assert.deepEqual(info, { type: "signup", hasSession: true, errorCode: null });
  assert.equal(JSON.stringify(info).includes("AAA"), false);
  assert.equal(JSON.stringify(info).includes("RRR"), false);

  assert.equal(parseAuthRedirect(`${SITE}/#access_token=a&type=magiclink`).type, "magiclink");
  assert.equal(parseAuthRedirect(`${SITE}/auth/reset-password#access_token=a&type=recovery`).type, "recovery");
  assert.equal(parseAuthRedirect(`${SITE}/#access_token=a&type=email_change`).type, "email_change");
  // OAuth callbacks carry no type.
  assert.equal(parseAuthRedirect(`${SITE}/auth/login?redirect=/dashboard#access_token=a`).type, "unknown");
  // Made-up types are not trusted as anything specific.
  assert.equal(parseAuthRedirect(`${SITE}/#access_token=a&type=admin`).type, "unknown");
});

test("a type without a session is ignored", () => {
  assert.deepEqual(parseAuthRedirect(`${SITE}/auth/reset-password#type=recovery`), {
    type: null,
    hasSession: false,
    errorCode: null,
  });
  assert.deepEqual(parseAuthRedirect(`${SITE}/auth/reset-password?type=recovery`), {
    type: null,
    hasSession: false,
    errorCode: null,
  });
  assert.deepEqual(parseAuthRedirect(`${SITE}/dashboard`), { type: null, hasSession: false, errorCode: null });
  assert.deepEqual(parseAuthRedirect(""), { type: null, hasSession: false, errorCode: null });
  assert.deepEqual(parseAuthRedirect(null), { type: null, hasSession: false, errorCode: null });
});

test("expired, used and invalid links report a sanitized error code", () => {
  assert.equal(
    parseAuthRedirect(
      `${SITE}/auth/login#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`,
    ).errorCode,
    "otp_expired",
  );
  assert.equal(parseAuthRedirect(`${SITE}/?error=access_denied`).errorCode, "access_denied");
  // Anything odd in the URL becomes a generic code rather than being echoed.
  assert.equal(
    parseAuthRedirect(`${SITE}/#error_code=%3Cscript%3Ealert(1)%3C/script%3E`).errorCode,
    "unknown_error",
  );
});

test("each link type lands somewhere sensible", () => {
  assert.equal(destinationAfterAuthLink("signup", ""), "/dashboard");
  assert.equal(destinationAfterAuthLink("magiclink", null), "/dashboard");
  assert.equal(destinationAfterAuthLink("invite", undefined), "/dashboard");
  assert.equal(destinationAfterAuthLink("unknown", ""), "/dashboard");
  assert.equal(destinationAfterAuthLink("signup", "/profile/abc?import=1"), "/profile/abc?import=1");
  assert.equal(destinationAfterAuthLink("magiclink", "/profile/abc?import=1"), "/profile/abc?import=1");
  assert.equal(destinationAfterAuthLink("email_change", "/dashboard"), "/settings");
});

test("a recovery session always goes to the reset page first", () => {
  assert.equal(destinationAfterAuthLink("recovery", ""), "/auth/reset-password");
  assert.equal(destinationAfterAuthLink("recovery", "/dashboard"), "/auth/reset-password");
  assert.equal(
    destinationAfterAuthLink("recovery", "/profile/abc?import=1"),
    "/auth/reset-password?next=%2Fprofile%2Fabc%3Fimport%3D1",
  );
});

test("link error messages never echo URL text", () => {
  assert.equal(authLinkErrorMessage(null), null);
  assert.match(authLinkErrorMessage("otp_expired") ?? "", /expired or was already used/);
  assert.match(authLinkErrorMessage("access_denied") ?? "", /isn't valid anymore/);
  assert.match(authLinkErrorMessage("unknown_error") ?? "", /couldn't complete sign-in/);
});
