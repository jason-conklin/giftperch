import assert from "node:assert/strict";
import test from "node:test";
import { buildAuthHref, safeInternalPath } from "./safeRedirect";

test("keeps same-site paths with query and hash", () => {
  assert.equal(safeInternalPath("/dashboard"), "/dashboard");
  assert.equal(
    safeInternalPath("/profile/AbC_123-xyz?import=1"),
    "/profile/AbC_123-xyz?import=1",
  );
  assert.equal(safeInternalPath("/gifts?recipientId=1#top"), "/gifts?recipientId=1#top");
});

test("rejects external and protocol-relative targets", () => {
  for (const value of [
    "https://evil.example/phish",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "evil.example/path",
    "/%0d%0aSet-Cookie:x",
    "/\u0000x",
    " //evil.example",
    "http:/evil.example",
  ]) {
    const result = safeInternalPath(value, "/fallback");
    assert.ok(
      result === "/fallback" || (result.startsWith("/") && !result.startsWith("//")),
      `unsafe value ${JSON.stringify(value)} produced ${result}`,
    );
  }
  assert.equal(safeInternalPath("https://evil.example"), "/dashboard");
  assert.equal(safeInternalPath("//evil.example"), "/dashboard");
  assert.equal(safeInternalPath("/\\evil.example"), "/dashboard");
});

test("falls back for empty, missing and auth-loop values", () => {
  assert.equal(safeInternalPath(null), "/dashboard");
  assert.equal(safeInternalPath(undefined, "/x"), "/x");
  assert.equal(safeInternalPath("   "), "/dashboard");
  assert.equal(safeInternalPath("/auth/login?redirect=/x"), "/dashboard");
  assert.equal(safeInternalPath("/auth"), "/dashboard");
  assert.equal(safeInternalPath("/" + "a".repeat(3000)), "/dashboard");
});

test("normalises dot segments without leaving the site", () => {
  assert.equal(safeInternalPath("/profile/../dashboard"), "/dashboard");
  assert.equal(safeInternalPath("/../../etc"), "/etc");
});

test("buildAuthHref encodes the return path", () => {
  assert.equal(
    buildAuthHref("signup", "/profile/tok?import=1"),
    "/auth/signup?redirect=/profile/tok%3Fimport%3D1",
  );
  assert.equal(buildAuthHref("login", "/dashboard"), "/auth/login?redirect=/dashboard");
  const params = new URLSearchParams(buildAuthHref("signup", "/profile/tok?import=1").split("?")[1]);
  assert.equal(params.get("redirect"), "/profile/tok?import=1");
  assert.equal(buildAuthHref("login", "https://evil.example"), "/auth/login");
  assert.equal(buildAuthHref("login", null), "/auth/login");
});
