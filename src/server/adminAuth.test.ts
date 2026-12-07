import assert from "node:assert/strict";
import test from "node:test";
import { bearerToken, isAdminUser, parseAdminEmails } from "./adminAuth";

// Placeholder addresses only: real administrator addresses live in server configuration.
const LIST = " Admin@Example.test , second@example.test,,not-an-email ";
const confirmed = "2026-01-01T00:00:00Z";

test("the admin list is parsed case-insensitively and ignores junk", () => {
  assert.deepEqual([...parseAdminEmails(LIST)].sort(), ["admin@example.test", "second@example.test"]);
  assert.equal(parseAdminEmails(undefined).size, 0);
  assert.equal(parseAdminEmails("").size, 0);
});

test("only confirmed users on the list are administrators", () => {
  assert.equal(isAdminUser({ email: "ADMIN@example.test", email_confirmed_at: confirmed }, LIST), true);
  assert.equal(isAdminUser({ email: "admin@example.test", email_confirmed_at: undefined }, LIST), false);
  assert.equal(isAdminUser({ email: "someone@example.test", email_confirmed_at: confirmed }, LIST), false);
  assert.equal(isAdminUser({ email: undefined, email_confirmed_at: confirmed }, LIST), false);
  assert.equal(isAdminUser(null, LIST), false);
});

test("with no list configured nobody is an administrator (fails closed)", () => {
  assert.equal(isAdminUser({ email: "admin@example.test", email_confirmed_at: confirmed }, undefined), false);
  assert.equal(isAdminUser({ email: "admin@example.test", email_confirmed_at: confirmed }, ""), false);
});

test("bearer tokens are read strictly", () => {
  assert.equal(bearerToken(new Headers({ authorization: "Bearer abc.def" })), "abc.def");
  assert.equal(bearerToken(new Headers({ authorization: "bearer abc" })), "abc");
  assert.equal(bearerToken(new Headers({ authorization: "Basic abc" })), null);
  assert.equal(bearerToken(new Headers({ authorization: "Bearer" })), null);
  assert.equal(bearerToken(new Headers({ authorization: "Bearer a b" })), null);
  assert.equal(bearerToken(new Headers()), null);
});
